/** A two-page PDF: page 1 is 200x100 points with a black bar, page 2 is a blank square. */
export function twoPagePdf(): Uint8Array {
	const objects = [
		'<</Type/Catalog/Pages 2 0 R>>',
		'<</Type/Pages/Kids[3 0 R 5 0 R]/Count 2>>',
		'<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]/Contents 4 0 R/Resources<<>>>>',
		streamObject('0 g 0 0 100 100 re f'),
		'<</Type/Page/Parent 2 0 R/MediaBox[0 0 50 50]/Resources<<>>>>',
	];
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
	out += `trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
	return new TextEncoder().encode(out);
}

function streamObject(content: string): string {
	return `<</Length ${content.length}>>\nstream\n${content}\nendstream`;
}
