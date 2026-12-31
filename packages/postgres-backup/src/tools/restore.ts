import { aborted, PostgresBackupError } from '../errors';

export interface Run {
	command: string[];
	env: Record<string, string>;
	signal?: AbortSignal | undefined;
}

const failed = (code: number) =>
	new PostgresBackupError(
		`postgresTarget: pg_restore ended with ${code}`,
		'RESTORE_FAILED',
		{ exitCode: code },
	);

/** `pg_restore -l`: the archive's table of contents. */
export async function tableOfContents(run: Run): Promise<string> {
	const child = Bun.spawn(run.command, {
		env: run.env,
		stdin: 'ignore',
		stdout: 'pipe',
		stderr: 'ignore',
		...(run.signal ? { signal: run.signal, killSignal: 'SIGKILL' } : {}),
	});
	const [list, code] = await Promise.all([
		new Response(child.stdout).text(),
		child.exited,
	]);
	if (run.signal?.aborted) throw aborted('postgresTarget');
	if (code !== 0) throw failed(code);
	return list;
}

/** Runs `pg_restore` on an archive that is already on disk. */
export async function restoreFile(run: Run): Promise<void> {
	const child = Bun.spawn(run.command, {
		env: run.env,
		stdin: 'ignore',
		stdout: 'ignore',
		stderr: 'ignore',
		...(run.signal ? { signal: run.signal, killSignal: 'SIGKILL' } : {}),
	});
	const code = await child.exited;
	if (run.signal?.aborted) throw aborted('postgresTarget');
	if (code !== 0) throw failed(code);
}

/**
 * Feeds `stream` to `pg_restore`'s standard input, reading it to its end
 * whatever the tool does: the engine reports altered bytes there. The
 * stream's own failure wins over the tool's, which it causes; the tool is
 * killed and waited for in every case.
 */
export async function restoreStream(
	run: Run,
	stream: ReadableStream<Uint8Array>,
): Promise<void> {
	const reader = stream.getReader();
	const child = Bun.spawn(run.command, {
		env: run.env,
		stdin: 'pipe',
		stdout: 'ignore',
		stderr: 'ignore',
	});
	const kill = () => {
		child.kill('SIGKILL');
		reader.cancel().catch(() => undefined);
	};
	run.signal?.addEventListener('abort', kill, { once: true });
	if (run.signal?.aborted) kill();
	try {
		let open = true;
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			if (!open) continue;
			try {
				await child.stdin.write(value);
				await child.stdin.flush();
			} catch {
				// The tool stopped reading: its exit code says why.
				open = false;
			}
		}
		if (open) await Promise.resolve(child.stdin.end()).catch(() => undefined);
		const code = await child.exited;
		if (run.signal?.aborted) throw aborted('postgresTarget');
		if (code !== 0) throw failed(code);
	} catch (error) {
		child.kill('SIGKILL');
		await child.exited;
		throw run.signal?.aborted ? aborted('postgresTarget') : error;
	} finally {
		run.signal?.removeEventListener('abort', kill);
	}
}
