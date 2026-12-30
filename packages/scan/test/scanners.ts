/** A fake server and a scanner on it, stopped after each test. */
import { afterEach } from 'bun:test';
import { createScanner, type ScannerOptions } from '../src';
import { type Behaviour, type FakeClamd, fakeClamd } from './clamd';

export function servers() {
	const open: FakeClamd[] = [];
	afterEach(async () => {
		for (const server of open.splice(0)) await server.stop();
	});
	return async (behaviour?: Behaviour, options: ScannerOptions = {}) => {
		const server = await fakeClamd(behaviour);
		open.push(server);
		const scanner = createScanner({
			host: '127.0.0.1',
			port: server.port,
			...options,
		});
		return { server, scanner };
	};
}
