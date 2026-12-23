import { describe } from 'manten';

describe('minifiers', async () => {
	await import('./specs/minifiers.ts');
	await import('./specs/parity.ts');
});
