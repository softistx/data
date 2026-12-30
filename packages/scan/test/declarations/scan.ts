// What an application exports from the package must be nameable in its `.d.ts`.
import { createScanner } from '@softistx/scan';
import { eicar, fakeScanner } from '@softistx/scan/testing';

export const scanner = createScanner({ host: '127.0.0.1' });
export const session = () => scanner.open();
export const verdict = () => scanner.scan(eicar());
export const version = () => scanner.version();
export const fake = fakeScanner({ script: [{ failure: 'TIMEOUT' }] });
