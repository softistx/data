import { deflateSync } from 'node:zlib';
import { chunk } from '../src/crop/png';
import { concat } from './images';

/**
 * Builders for inputs that carry metadata, and a reader for what a WebP
 * still holds. The segments are minimal but real: an EXIF block with an
 * Orientation tag and GPS tags, and an ICC profile header.
 */

function u16(value: number): number[] {
	return [value & 0xff, value >> 8];
}

function u32(value: number): number[] {
	return [
		value & 0xff,
		(value >> 8) & 0xff,
		(value >> 16) & 0xff,
		(value >>> 24) & 0xff,
	];
}

function entry(tag: number, type: number, count: number, value: number[]) {
	const field = [...value, 0, 0, 0, 0].slice(0, 4);
	return [...u16(tag), ...u16(type), ...u32(count), ...field];
}

export type ExifOptions = {
	/** The EXIF Orientation tag, 1 to 8; left out when undefined. */
	orientation?: number;
	/** Add a GPS IFD with a latitude. */
	gps?: boolean;
};

/** The body of an EXIF block: a little-endian TIFF with IFD0 and, maybe, GPS. */
function exifBody(options: ExifOptions = {}): Uint8Array {
	const ifd0: number[][] = [];
	if (options.orientation !== undefined) {
		ifd0.push(entry(0x0112, 3, 1, u16(options.orientation)));
	}
	const gpsAt = 8 + 2 + (ifd0.length + (options.gps ? 1 : 0)) * 12 + 4;
	if (options.gps) ifd0.push(entry(0x8825, 4, 1, u32(gpsAt)));
	const out: number[] = [0x49, 0x49, 0x2a, 0x00, ...u32(8)];
	out.push(...u16(ifd0.length), ...ifd0.flat(), ...u32(0));
	if (options.gps) {
		const dataAt = gpsAt + 2 + 2 * 12 + 4;
		out.push(
			...u16(2),
			...entry(0x0001, 2, 2, [0x4e, 0]),
			...entry(0x0002, 5, 3, u32(dataAt)),
			...u32(0),
		);
		for (const [numerator, denominator] of [
			[48, 1],
			[51, 1],
			[2940, 100],
		] as const) {
			out.push(...u32(numerator), ...u32(denominator));
		}
	}
	return new Uint8Array(out);
}

/** The text a fixture profile carries, to search an output for. */
export const ICC_TEXT = 'icc-secret-profile';

/** An ICC profile: a valid header (`acsp`) and one `cprt` tag holding `ICC_TEXT`. */
function iccProfile(): Uint8Array {
	const text = ascii(`text\0\0\0\0${ICC_TEXT}\0`);
	const tableEnd = 128 + 4 + 12;
	const size = tableEnd + text.length;
	const profile = new Uint8Array(size);
	const view = new DataView(profile.buffer);
	view.setUint32(0, size);
	view.setUint32(8, 0x02100000);
	profile.set(ascii('mntrRGB XYZ '), 12);
	profile.set(ascii('acsp'), 36);
	view.setUint32(128, 1); // one tag
	profile.set(ascii('cprt'), 132);
	view.setUint32(136, tableEnd);
	view.setUint32(140, text.length);
	profile.set(text, tableEnd);
	return profile;
}

function segment(marker: number, payload: Uint8Array): Uint8Array {
	const out = new Uint8Array(4 + payload.length);
	out.set([
		0xff,
		marker,
		(payload.length + 2) >> 8,
		(payload.length + 2) & 0xff,
	]);
	out.set(payload, 4);
	return out;
}

const ascii = (text: string) =>
	new Uint8Array([...text].map((c) => c.charCodeAt(0)));

/** The JPEG with an APP1 EXIF segment spliced in right after its SOI. */
export function withExif(jpeg: Uint8Array, options: ExifOptions): Uint8Array {
	const app1 = segment(0xe1, concat([ascii('Exif\0\0'), exifBody(options)]));
	return concat([jpeg.subarray(0, 2), app1, jpeg.subarray(2)]);
}

/** The JPEG with an APP2 ICC_PROFILE segment spliced in after its SOI. */
export function withIcc(jpeg: Uint8Array): Uint8Array {
	const app2 = segment(
		0xe2,
		concat([ascii('ICC_PROFILE\0'), new Uint8Array([1, 1]), iccProfile()]),
	);
	return concat([jpeg.subarray(0, 2), app2, jpeg.subarray(2)]);
}

/** The PNG with an `iCCP` and an `eXIf` chunk spliced in before its IDAT. */
export function pngWithMetadata(png: Uint8Array): Uint8Array {
	const iccp = chunk(
		'iCCP',
		concat([ascii('test\0\0'), new Uint8Array(deflateSync(iccProfile()))]),
	);
	const exif = chunk('eXIf', exifBody({ orientation: 1, gps: true }));
	const at = png.indexOf(0x49, 33); // first 'I' after IHDR: the IDAT type
	const idat = at - 4;
	return concat([png.subarray(0, idat), iccp, exif, png.subarray(idat)]);
}

/** The FourCCs of a WebP's RIFF chunks, in order. */
export function webpChunks(bytes: Uint8Array): string[] {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const names: string[] = [];
	for (let at = 12; at + 8 <= bytes.length; ) {
		names.push(String.fromCharCode(...bytes.subarray(at, at + 4)));
		const length = view.getUint32(at + 4, true);
		at += 8 + length + (length & 1);
	}
	return names;
}

/** The JPEG with an APP13 (Photoshop IPTC) segment spliced in after its SOI. */
export function withIptc(jpeg: Uint8Array): Uint8Array {
	const app13 = segment(
		0xed,
		concat([ascii('Photoshop 3.0\0'), ascii('8BIM'), ascii('iptc-secret')]),
	);
	return concat([jpeg.subarray(0, 2), app13, jpeg.subarray(2)]);
}

/** The JPEG with a COM segment spliced in after its SOI. */
export function withComment(jpeg: Uint8Array, text: string): Uint8Array {
	return concat([
		jpeg.subarray(0, 2),
		segment(0xfe, ascii(text)),
		jpeg.subarray(2),
	]);
}

/** The JPEG with bytes appended after its EOI. */
export function withTrailer(jpeg: Uint8Array, text: string): Uint8Array {
	return concat([jpeg, ascii(text)]);
}

/** The marker bytes of a JPEG's segments before its scan, in order. */
export function jpegMarkers(bytes: Uint8Array): number[] {
	const markers: number[] = [];
	for (let at = 2; at + 4 <= bytes.length; ) {
		if (bytes[at] !== 0xff) break;
		const marker = bytes[at + 1] as number;
		markers.push(marker);
		if (marker === 0xda) break; // SOS: the entropy-coded data follows
		at += 2 + (((bytes[at + 2] as number) << 8) | (bytes[at + 3] as number));
	}
	return markers;
}

/** The PNG with `tEXt`, `zTXt`, `iTXt` and `eXIf` chunks (and `iCCP`) before its IDAT. */
export function pngWithText(png: Uint8Array): Uint8Array {
	const text = chunk('tEXt', ascii('Comment\0text-secret'));
	const international = chunk(
		'iTXt',
		concat([
			ascii('Author\0'),
			new Uint8Array([0, 0]),
			ascii('\0\0itxt-secret'),
		]),
	);
	const compressed = chunk(
		'zTXt',
		concat([
			ascii('Software\0\0'),
			new Uint8Array(deflateSync(ascii('ztxt-secret'))),
		]),
	);
	const withMeta = pngWithMetadata(png);
	const at = idatOffset(withMeta);
	return concat([
		withMeta.subarray(0, at),
		text,
		compressed,
		international,
		withMeta.subarray(at),
	]);
}

/** The offset of a PNG's first IDAT chunk, found by walking its chunks. */
function idatOffset(bytes: Uint8Array): number {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let at = 8;
	while (String.fromCharCode(...bytes.subarray(at + 4, at + 8)) !== 'IDAT') {
		at += 12 + view.getUint32(at);
	}
	return at;
}

/** The chunk types of a PNG, in order. */
export function pngChunks(bytes: Uint8Array): string[] {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const names: string[] = [];
	for (let at = 8; at + 8 <= bytes.length; ) {
		names.push(String.fromCharCode(...bytes.subarray(at + 4, at + 8)));
		at += 12 + view.getUint32(at);
	}
	return names;
}

function riffChunk(type: string, payload: Uint8Array): Uint8Array {
	const header = new Uint8Array(8);
	header.set(ascii(type));
	new DataView(header.buffer).setUint32(4, payload.length, true);
	const pad = payload.length & 1 ? new Uint8Array(1) : new Uint8Array(0);
	return concat([header, payload, pad]);
}

/** The WebP wrapped in a `VP8X` header, with an `ICCP` chunk before its image and an `EXIF` and an `XMP ` chunk after it. */
export function webpWithMetadata(
	webp: Uint8Array,
	size: { width: number; height: number },
): Uint8Array {
	const extended = new Uint8Array(10);
	extended[0] = 0x20 | 0x08 | 0x04; // ICC, EXIF and XMP present
	extended.set(u24(size.width - 1), 4);
	extended.set(u24(size.height - 1), 7);
	const body = concat([
		ascii('WEBP'),
		riffChunk('VP8X', extended),
		riffChunk('ICCP', iccProfile()),
		webp.subarray(12), // the image's own chunk
		riffChunk(
			'EXIF',
			concat([ascii('Exif\0\0'), exifBody({ orientation: 1, gps: true })]),
		),
		riffChunk('XMP ', ascii('<x:xmpmeta>xmp-secret</x:xmpmeta>')),
	]);
	const riff = new Uint8Array(8);
	riff.set(ascii('RIFF'));
	new DataView(riff.buffer).setUint32(4, body.length, true);
	return concat([riff, body]);
}

function u24(value: number): number[] {
	return [value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff];
}
