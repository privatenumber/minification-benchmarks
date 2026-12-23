import { describe } from 'manten';

describe('artifacts', async () => {
	await import('./specs/unpreserve-comments.ts');
	await import('./specs/artifact.ts');
});
