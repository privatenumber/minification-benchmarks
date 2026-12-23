import { describe } from 'manten';

describe('benchmark', async () => {
	await import('./specs/benchmark.ts');
	await import('./specs/stats-and-compression.ts');
	await import('./specs/timeout-and-runner.ts');
	await import('./specs/compare.ts');
});
