import { aborted, PostgresBackupError } from '../errors';

export interface Dump {
	command: string[];
	env: Record<string, string>;
	signal?: AbortSignal | undefined;
}

/**
 * What `pg_dump` writes to its standard output, as a stream that fails — and
 * never just ends — when the tool did not end with 0. Its standard error is
 * discarded: it can quote rows.
 */
export function dumpStream(dump: Dump): ReadableStream<Uint8Array> {
	if (dump.signal?.aborted) throw aborted('postgresSource');
	const child = Bun.spawn(dump.command, {
		env: dump.env,
		stdin: 'ignore',
		stdout: 'pipe',
		stderr: 'ignore',
	});
	const kill = () => child.kill('SIGKILL');
	dump.signal?.addEventListener('abort', kill, { once: true });
	const reader = child.stdout.getReader();
	const ended = async () => {
		const code = await child.exited;
		dump.signal?.removeEventListener('abort', kill);
		return code;
	};
	return new ReadableStream<Uint8Array>({
		async pull(controller) {
			const { done, value } = await reader.read();
			if (!done) return controller.enqueue(value);
			const code = await ended();
			if (dump.signal?.aborted) throw aborted('postgresSource');
			if (code !== 0) {
				throw new PostgresBackupError(
					`postgresSource: pg_dump ended with ${code}`,
					'DUMP_FAILED',
					{ exitCode: code },
				);
			}
			controller.close();
		},
		async cancel() {
			kill();
			await reader.cancel().catch(() => undefined);
			await ended();
		},
	});
}
