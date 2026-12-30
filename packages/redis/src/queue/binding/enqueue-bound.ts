import { QueueError } from '../../errors/queue-error';
import { clampTimeout } from '../timers';

/** How long `add` waits for Redis when nothing says otherwise. */
const DEFAULT_ENQUEUE_TIMEOUT_MS = 10_000;

/**
 * Checks an `enqueueTimeoutMs` before anything is sent: a bare `TypeError`,
 * like every other option of a queue call.
 */
export function checkEnqueueTimeout(
	call: string,
	queue: string,
	value: unknown,
): number | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
		throw new TypeError(
			`${call} on "${queue}": enqueueTimeoutMs is a whole number of milliseconds, 1 or more`,
		);
	}
	return value;
}

/** The bound of one call: its own, else the binding's, else the default. */
export function enqueueBound(
	call: 'add' | 'addMany',
	queue: string,
	own: unknown,
	bound: number | undefined,
): number {
	return clampTimeout(
		checkEnqueueTimeout(call, queue, own) ??
			bound ??
			DEFAULT_ENQUEUE_TIMEOUT_MS,
	);
}

/**
 * What `add` rejects with past its bound. The command cannot be withdrawn, so
 * the message says the job may be there all the same.
 */
export function enqueueTimedOut(
	call: 'add' | 'addMany',
	queue: string,
	timeoutMs: number,
	job: string | undefined,
): QueueError {
	const added = call === 'add' ? 'the job' : 'jobs';
	return new QueueError(
		'ENQUEUE_TIMEOUT',
		queue,
		`${call} on "${queue}": Redis did not answer within ${timeoutMs}ms; the script was sent and may still run, so ${added} may have been added`,
		job,
	);
}
