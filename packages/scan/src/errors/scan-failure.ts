/** Why the scanner could not answer. */
export type ScanFailureCode =
	'UNREACHABLE' | 'TIMEOUT' | 'PROTOCOL' | 'ABORTED';

/**
 * The scanner did not give a verdict. It never means the body is clean.
 * `cause` holds the socket's error, or the signal's reason, when there is one.
 */
export class ScanFailure extends Error {
	override readonly name = 'ScanFailure';
	readonly code: ScanFailureCode;

	constructor(
		code: ScanFailureCode,
		message: string,
		options?: { cause?: unknown },
	) {
		super(message, options);
		this.code = code;
	}
}
