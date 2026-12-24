import { describe } from 'manten';

// Keep CPU-heavy minification and service teardown out of the timeout tests.
await describe('benchmark', async () => {
	await import('./specs/benchmark.ts');
	await import('./specs/stats-and-compression.ts');
	await import('./specs/timeout-and-runner.ts');
});

await describe('bench-compare', async () => {
	await import('./specs/compare.ts');
});

await describe('ESM artifacts', async () => {
	await import('./specs/esm-artifacts.ts');
});
