import { describe, expect, test } from 'bun:test';
import { rejection } from '../../test/rejection';
import { ScanFailure, type Scanner } from '..';
import { eicar, fakeScanner } from '.';

const bytes = new TextEncoder().encode('hello');

describe('fakeScanner', () => {
	test('is a Scanner, clean by default, and records what it was given', async () => {
		const fake = fakeScanner();
		const scanner: Scanner = fake;
		expect(await scanner.scan(new Blob(['hello']).stream())).toEqual({
			status: 'clean',
		});
		const session = await scanner.open();
		await session.write(bytes);
		session.abort();
		expect(fake.scans.map((scan) => scan.state)).toEqual(['ended', 'aborted']);
		expect(fake.scans.map((scan) => scan.bytes)).toEqual([bytes, bytes]);
		await scanner.ping();
		expect((await scanner.version()).engine).toBe('0.0.0');
	});

	test('a verdict', async () => {
		const verdict = { status: 'infected', signature: 'Test' } as const;
		expect(await fakeScanner({ verdict }).scan(bytes)).toEqual(verdict);
	});

	test('a failure fails every call with its code', async () => {
		const fake = fakeScanner({ failure: 'UNREACHABLE' });
		for (const call of [
			fake.scan(bytes),
			fake.open(),
			fake.ping(),
			fake.version(),
		]) {
			const error = await rejection(call);
			expect(error).toBeInstanceOf(ScanFailure);
			expect(error).toMatchObject({ code: 'UNREACHABLE' });
		}
	});

	test('a script gives one outcome per scan, and refuses one too many', async () => {
		const fake = fakeScanner({
			script: [{ failure: 'TIMEOUT' }, { verdict: { status: 'clean' } }],
		});
		expect(await rejection(fake.scan(bytes))).toMatchObject({
			code: 'TIMEOUT',
		});
		expect(await fake.scan(bytes)).toEqual({ status: 'clean' });
		expect(await rejection(fake.scan(bytes))).toMatchObject({
			message: 'fakeScanner: the script has no scan number 3',
		});
	});

	test('an aborted signal ends it, a stalled source included', async () => {
		const controller = new AbortController();
		const fake = fakeScanner();
		const scan = rejection(
			fake.scan(new ReadableStream(), { signal: controller.signal }),
		);
		await Bun.sleep(10);
		controller.abort();
		expect(await scan).toMatchObject({ code: 'ABORTED' });
	});
});

describe('eicar', () => {
	test('is the 68 bytes of the test file', () => {
		expect(eicar()).toHaveLength(68);
		expect(new Bun.CryptoHasher('sha256').update(eicar()).digest('hex')).toBe(
			'275a021bbfb6489e54d471899f7db9d1663fc695ec2fe2a2c4538aabf651fd0f',
		);
	});
});
