import { createMinifier } from '@minification-benchmarks/minifiers';

// A deterministic clock in this worker makes the timing assertion independent of CPU load.
let now = 0n;
process.hrtime.bigint = () => now;

const run = () => {
	now += 2_000_000n;
	process.send!({ type: 'minify' });
	return 'module.exports=42;';
};

export default createMinifier('esbuild', {
	default: run,
	fail: () => {
		run();
		throw new Error('failed');
	},
}, {
	setup: async () => {
		await Promise.resolve();
		now += 20_000_000_000n;
		process.send!({ type: 'setup' });
	},
	teardown: async () => {
		await Promise.resolve();
		now += 20_000_000_000n;
		process.send!({ type: 'teardown' });
	},
});
