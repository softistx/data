/**
 * The EICAR test file: harmless bytes every antivirus reports. They are put
 * together at run time, so that no file of this package is reported itself.
 */
export function eicar(): Uint8Array {
	const parts = [
		'X5O!P%@AP[4',
		String.fromCharCode(92),
		'PZX54(P^)7CC)7}$',
		'EICAR',
		'STANDARD',
		'ANTIVIRUS',
		'TEST',
		'FILE!$H+H*',
	];
	const head = parts.slice(0, 3).join('');
	const name = parts.slice(3).join('-');
	return new TextEncoder().encode(head + name);
}
