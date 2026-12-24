/** Tiny PDFs written by hand: no file, no third-party writer, no private content. */

/** Objects numbered from 1 (the first is the catalog), with their cross-reference table. */
function buildPdf(objects: string[], trailer = ''): Uint8Array {
	let out = '%PDF-1.4\n';
	const offsets: number[] = [];
	objects.forEach((body, i) => {
		offsets.push(out.length);
		out += `${i + 1} 0 obj\n${body}\nendobj\n`;
	});
	const xref = out.length;
	out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	for (const offset of offsets) {
		out += `${String(offset).padStart(10, '0')} 00000 n \n`;
	}
	out += `trailer\n<</Size ${objects.length + 1}/Root 1 0 R${trailer}>>\nstartxref\n${xref}\n%%EOF\n`;
	return new TextEncoder().encode(out);
}

function streamObject(content: string): string {
	return `<</Length ${content.length}>>\nstream\n${content}\nendstream`;
}

/** A two-page PDF: page 1 is 200x100 points with a black bar, page 2 is a blank square. */
export function twoPagePdf(): Uint8Array {
	return buildPdf([
		'<</Type/Catalog/Pages 2 0 R>>',
		'<</Type/Pages/Kids[3 0 R 5 0 R]/Count 2>>',
		'<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]/Contents 4 0 R/Resources<<>>>>',
		streamObject('0 g 0 0 100 100 re f'),
		'<</Type/Page/Parent 2 0 R/MediaBox[0 0 50 50]/Resources<<>>>>',
	]);
}

/** `\001` to `\005` in a `textPdf` string: what `/F2` maps them to. */
const UNICODE = ['FB01', 'D83DDE00', '05E9', '05DC', '05DD'];

const TO_UNICODE = `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CMapName /Fixture def
1 begincodespacerange <00> <FF> endcodespacerange
${UNICODE.length} beginbfchar
${UNICODE.map((hex, i) => `<0${i + 1}> <${hex}>`).join('\n')}
endbfchar
endcmap
end end`;

/**
 * One 200x200 page per string, each a content stream: `/F1` is Helvetica in
 * WinAnsi (`\351` is é), `/F2` maps the codes of `UNICODE`.
 */
export function textPdf(contents: string[]): Uint8Array {
	const kids = contents.map((_, i) => `${6 + i * 2} 0 R`).join(' ');
	return buildPdf([
		'<</Type/Catalog/Pages 2 0 R>>',
		`<</Type/Pages/Kids[${kids}]/Count ${contents.length}>>`,
		'<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>',
		'<</Type/Font/Subtype/Type1/BaseFont/Helvetica/ToUnicode 5 0 R>>',
		streamObject(TO_UNICODE),
		...contents.flatMap((content, i) => [
			`<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Contents ${7 + i * 2} 0 R/Resources<</Font<</F1 3 0 R/F2 4 0 R>>>>>>`,
			streamObject(content),
		]),
	]);
}

/** The content of a page showing these lines, top to bottom. */
export function lines(...texts: string[]): string {
	const shown = texts.map((text) => `(${text}) Tj`).join(' 0 -20 Td ');
	return `BT /F1 12 Tf 10 180 Td ${shown} ET`;
}

/** A PDF locked with a password: the standard handler, and a key no password opens. */
export function encryptedPdf(): Uint8Array {
	const key = '00'.repeat(32);
	return buildPdf(
		[
			'<</Type/Catalog/Pages 2 0 R>>',
			'<</Type/Pages/Kids[3 0 R]/Count 1>>',
			'<</Type/Page/Parent 2 0 R/MediaBox[0 0 50 50]>>',
			`<</Filter/Standard/V 1/R 2/O<${key}>/U<${key}>/P -4>>`,
		],
		`/Encrypt 4 0 R/ID[<${'ab'.repeat(16)}><${'ab'.repeat(16)}>]`,
	);
}
