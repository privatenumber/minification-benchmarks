import { describe } from 'manten';

describe('site', async () => {
	await import('./specs/scoring.ts');
	await import('./specs/history.ts');
});
