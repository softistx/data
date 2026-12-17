import type { SniffedFormat } from '../input/sniff';

/**
 * Drops the metadata blocks of an encoded picture at the container level, no
 * pixel decoded: `Bun.Image` carries an ICC profile into its output, so what it
 * encodes is cleaned before it is returned.
 *
 * - JPEG: the APP1 to APP13 and APP15 segments (EXIF, XMP, ICC, IPTC...) and
 *   COM. APP0 and the Adobe APP14 stay, since a decoder needs them.
 * - PNG: `iCCP`, `eXIf`, `tEXt`, `zTXt`, `iTXt` and `tIME`.
 * - WebP: `ICCP`, `EXIF` and `XMP `, with their flags cleared in `VP8X`.
 *
 * A picture of another format, or bytes that do not parse, come back as they
 * are.
 */
export function stripMetadata(
	bytes: Uint8Array,
	format: Exclude<SniffedFormat, 'heic'>,
): Uint8Array {
	if (format === 'jpeg') return stripJpeg(bytes);
	if (format === 'png') return stripPng(bytes);
	return stripWebp(bytes);
}

function join(parts: Uint8Array[]): Uint8Array {
	const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out;
}

const DROPPED_SEGMENTS = new Set([
	0xe1, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xeb, 0xec, 0xed,
	0xef, 0xfe,
]);

function isStandalone(marker: number): boolean {
	return marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8);
}

function stripJpeg(bytes: Uint8Array): Uint8Array {
	if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes;
	const kept: Uint8Array[] = [bytes.subarray(0, 2)];
	let at = 2;
	while (at + 2 <= bytes.length && bytes[at] === 0xff) {
		let start = at;
		while (bytes[start + 1] === 0xff) start++; // fill bytes before a marker
		const marker = bytes[start + 1] as number;
		if (marker === 0xda) break; // SOS: the scan runs to the end
		if (isStandalone(marker)) {
			kept.push(bytes.subarray(start, start + 2));
			at = start + 2;
			continue;
		}
		if (start + 4 > bytes.length) return bytes;
		const end =
			start +
			2 +
			(((bytes[start + 2] as number) << 8) | (bytes[start + 3] as number));
		if (end > bytes.length) return bytes;
		if (!DROPPED_SEGMENTS.has(marker)) kept.push(bytes.subarray(start, end));
		at = end;
	}
	kept.push(bytes.subarray(at));
	return join(kept);
}

const DROPPED_CHUNKS = new Set([
	'iCCP',
	'eXIf',
	'tEXt',
	'zTXt',
	'iTXt',
	'tIME',
]);

function stripPng(bytes: Uint8Array): Uint8Array {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const kept: Uint8Array[] = [bytes.subarray(0, 8)];
	let at = 8;
	while (at + 12 <= bytes.length) {
		const end = at + 12 + view.getUint32(at);
		if (end > bytes.length) return bytes;
		const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
		if (!DROPPED_CHUNKS.has(type)) kept.push(bytes.subarray(at, end));
		at = end;
	}
	kept.push(bytes.subarray(at));
	return join(kept);
}

const DROPPED_RIFF = new Set(['ICCP', 'EXIF', 'XMP ']);
const VP8X_METADATA_FLAGS = 0x20 | 0x08 | 0x04; // ICC, EXIF, XMP

function stripWebp(bytes: Uint8Array): Uint8Array {
	if (
		bytes.length < 12 ||
		String.fromCharCode(...bytes.subarray(0, 4)) !== 'RIFF' ||
		String.fromCharCode(...bytes.subarray(8, 12)) !== 'WEBP'
	) {
		return bytes;
	}
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const kept: Uint8Array[] = [];
	let at = 12;
	while (at + 8 <= bytes.length) {
		const length = view.getUint32(at + 4, true);
		const end = at + 8 + length + (length & 1);
		if (end > bytes.length + (length & 1)) return bytes;
		const type = String.fromCharCode(...bytes.subarray(at, at + 4));
		if (!DROPPED_RIFF.has(type)) {
			const chunk = bytes.slice(at, Math.min(end, bytes.length));
			if (type === 'VP8X' && chunk.length > 8) {
				chunk[8] = (chunk[8] as number) & ~VP8X_METADATA_FLAGS;
			}
			kept.push(chunk);
		}
		at = end;
	}
	const body = join(kept);
	const out = new Uint8Array(12 + body.length);
	out.set(bytes.subarray(0, 12));
	out.set(body, 12);
	new DataView(out.buffer).setUint32(4, out.length - 8, true);
	return out;
}
