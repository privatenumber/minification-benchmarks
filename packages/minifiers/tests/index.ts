import { describe } from 'manten';

await describe('minifiers', async () => {
	await import('./specs/minifiers.ts');
	await import('./specs/parity.ts');
});

await describe('semantics', async () => {
	await import('./specs/semantics.ts');
});
