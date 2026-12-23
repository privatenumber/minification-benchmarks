import { describe } from 'manten';

describe('data', async () => {
	await import('./specs/scoring.ts');
	await import('./specs/charts-and-readme.ts');
	await import('./specs/ai-prompt.ts');
});
