/** Reading what `clamd` answers. An answer this cannot read is never `clean`. */
import { ScanFailure } from './errors/scan-failure';
import type { ScannerVersion, Verdict } from './types';

function unknownReply(reply: string): ScanFailure {
	return new ScanFailure(
		'PROTOCOL',
		`clamd gave an unexpected reply: ${JSON.stringify(reply.slice(0, 200))}`,
	);
}

export function readVerdict(reply: string): Verdict {
	if (reply === 'stream: OK') return { status: 'clean' };
	if (reply === 'INSTREAM size limit exceeded. ERROR') {
		return { status: 'unscannable', reason: 'too-large' };
	}
	const signature = /^stream: (.+) FOUND$/.exec(reply)?.[1];
	if (signature === undefined) throw unknownReply(reply);
	if (signature.startsWith('Heuristics.Encrypted.')) {
		return { status: 'unscannable', reason: 'encrypted' };
	}
	if (signature.startsWith('Heuristics.Limits.Exceeded')) {
		return { status: 'unscannable', reason: 'limits' };
	}
	return { status: 'infected', signature };
}

export function readPong(reply: string): void {
	if (reply !== 'PONG') throw unknownReply(reply);
}

/** `ClamAV 1.5.5/27890/<date>`, or `ClamAV 1.5.5` with no database loaded. */
export function readVersion(reply: string): ScannerVersion {
	const match = /^ClamAV ([^/]+)(?:\/(\d+)\/(.+))?$/.exec(reply);
	const [, engine, signatures, signatureDate] = match ?? [];
	if (engine === undefined) throw unknownReply(reply);
	return signatures === undefined
		? { engine }
		: { engine, signatures: Number(signatures), signatureDate };
}
