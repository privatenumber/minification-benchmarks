import fs from 'node:fs/promises';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, test } from 'manten';
import {
	runMinifierWorker,
	runSingleBenchmark,
} from '../../benchmark/run-benchmark.ts';
import { benchmarkAverage } from '../../benchmark-all/benchmark.ts';

test('IPC workers exclude setup and teardown from every timed iteration, including failures', async ({ signal }) => {
	const run = async (workerPath: string, args: string[], instance = 'default') => {
		const child = fork(new URL(workerPath, import.meta.url), [
			'--artifact',
			'react',
			'--minifier',
			'../../bench/tests/fixtures/ipc-minifier.ts',
			'--instance',
			instance,
			...args,
		], { signal });
		const events: string[] = [];
		child.on('message', ({ type, time }: {
			type: string;
			time?: number;
		}) => {
			events.push(type === 'minified' ? `minified:${time}` : type);
			if (type === 'ready') {
				child.send({ type: 'start' });
			}
		});
		const [exitCode] = await once(child, 'exit');
		expect(exitCode).toBe(instance === 'fail' ? 1 : 0);
		return events;
	};

	const iteration = ['ready', 'minify', 'minified:2'];
	expect(await run('../../benchmark/minify-worker.ts', [])).toStrictEqual([
		'setup', ...iteration, 'teardown', 'done',
	]);
	expect(await run('../../compare/compare-worker.ts', ['--warmup', '1', '--runs', '2'])).toStrictEqual([
		'setup', ...iteration, ...iteration, ...iteration, 'teardown', 'done',
	]);
	expect(await run('../../benchmark/minify-worker.ts', [], 'fail')).toStrictEqual([
		'setup', ...iteration, 'teardown', 'error',
	]);
}, 10_000);

test('cold benchmarks skip warmup by default and omit subprocess RSS', async () => {
	const phases: string[] = [];
	const result = await benchmarkAverage('react', 'esbuild.ts', 'default', 2, {
		skipPostValidation: true,
		readOutput: async () => 'module.exports=1;',
		runWorker: async ({ phase }) => {
			phases.push(phase);
			return {
				time: 1,
				minifiedBytes: 17,
				outputHash: 'same',
			};
		},
	});
	assert.ok('data' in result);
	expect(phases).toStrictEqual(['measured', 'measured']);
	expect(result.data.warmupRuns).toBe(0);
	expect(result.data.maxRSS).toBeUndefined();
});

test('minifier timeout kills blocking minifiers and descendants without charging startup time', async () => {
	const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bench-timeout-isolation-'));
	const descendantPidFile = path.join(directory, 'descendant.pid');
	let descendantPid: number | undefined;

	try {
		// 1. Slow startup (450ms) BEFORE 'ready' does NOT trigger 250ms minifierTimeout
		const slowStartupWorker = path.join(directory, 'slow-startup.mjs');
		await fs.writeFile(
			slowStartupWorker,
			`
			import { setTimeout as sleep } from 'node:timers/promises';
			await sleep(450);
			process.on('message', (message) => {
				if (message?.type !== 'start') return;
				process.send({ type: 'minified', time: 5 });
				process.send({ type: 'done', time: 5, minifiedBytes: 12, outputHash: 'abc123', maxRSS: 1024 });
				process.exit(0);
			});
			process.send({ type: 'ready' });
			`,
		);

		const startupResult = await runMinifierWorker({
			artifact: 'react',
			minifier: 'esbuild',
			minifierTimeout: 250,
			startupTimeout: 5000,
			workerPath: slowStartupWorker,
			workerArgs: [],
		});
		expect('error' in startupResult).toBe(false);
		if (!('error' in startupResult)) {
			expect(startupResult.time).toBe(5);
			expect(startupResult.minifiedBytes).toBe(12);
		}

		// 2. Synchronous blocking hang AFTER 'start' hits minifierTimeout and SIGKILLs descendants
		const blockingWorker = path.join(directory, 'blocking-worker.mjs');
		await fs.writeFile(
			blockingWorker,
			`
			import fs from 'node:fs';
			import { spawn } from 'node:child_process';
			const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
			fs.writeFileSync(${JSON.stringify(descendantPidFile)}, String(child.pid));
			process.on('message', (message) => {
				if (message?.type !== 'start') return;
				const deadline = Date.now() + 5000;
				while (Date.now() < deadline) {}
			});
			process.send({ type: 'ready' });
			`,
		);

		const started = Date.now();
		const timeoutResult = await runMinifierWorker({
			artifact: 'react',
			minifier: 'esbuild',
			minifierTimeout: 250,
			startupTimeout: 5000,
			workerPath: blockingWorker,
			workerArgs: [],
		});
		const elapsed = Date.now() - started;

		expect(timeoutResult).toStrictEqual({ error: { message: 'timeout' } });
		expect(elapsed).toBeLessThan(2000);

		descendantPid = Number(await fs.readFile(descendantPidFile, 'utf8'));
		await delay(100);
		assert.throws(() => process.kill(descendantPid!, 0), { code: 'ESRCH' });
	} finally {
		if (descendantPid) {
			try {
				process.kill(descendantPid, 'SIGKILL');
			} catch {
				// Already terminated.
			}
		}
		await fs.rm(directory, {
			recursive: true,
			force: true,
		});
	}
}, 10_000);

test('slow validation outside minifier does not trigger minifier timeout', async () => {
	const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bench-validation-isolation-'));

	try {
		const fastMinifyWorker = path.join(directory, 'fast-minify.mjs');
		await fs.writeFile(
			fastMinifyWorker,
			`
			import fs from 'node:fs';
			const outputIndex = process.argv.indexOf('--output');
			const outputPath = outputIndex === -1 ? undefined : process.argv[outputIndex + 1];
			process.on('message', (message) => {
				if (message?.type !== 'start') return;
				const code = 'module.exports=42;';
				process.send({ type: 'minified', time: 4 });
				if (outputPath) {
					fs.writeFileSync(outputPath, code, 'utf8');
				}
				process.send({ type: 'done', time: 4, minifiedBytes: Buffer.byteLength(code), outputHash: 'deadbeef', maxRSS: 2048 });
				process.exit(0);
			});
			process.send({ type: 'ready' });
			`,
		);

		const slowValidateWorker = path.join(directory, 'slow-validate.mjs');
		await fs.writeFile(
			slowValidateWorker,
			`
			import { setTimeout as sleep } from 'node:timers/promises';
			await sleep(500);
			process.exit(0);
			`,
		);

		// minifierTimeout (200ms) is much shorter than validation (500ms), yet succeeds
		const result = await runSingleBenchmark({
			artifact: 'react',
			minifier: 'esbuild',
			skipPreValidation: true,
			minifierTimeout: 200,
			validationTimeout: 5000,
			minifyWorkerPath: fastMinifyWorker,
			validateWorkerPath: slowValidateWorker,
			validateWorkerArgs: [],
		});

		expect('error' in result).toBe(false);
		if (!('error' in result)) {
			expect(result.data.time).toBe(4);
			expect(result.data.minifiedBytes).toBe(18);
			expect(result.data.brotliBytes).toBeGreaterThan(0);
			expect(result.data.zstdBytes).toBeGreaterThan(0);
		}
	} finally {
		await fs.rm(directory, {
			recursive: true,
			force: true,
		});
	}
}, 10_000);

test('benchmarkAverage runs warmup, validates once, computes stats, and detects non-determinism', async () => {
	const phases: string[] = [];
	const outputPaths: (string | undefined)[] = [];
	let validationCalls = 0;
	const measuredTimes = [14, 10, 12, 100, 11];

	const success = await benchmarkAverage(
		'react',
		'esbuild.ts',
		'default',
		measuredTimes.length,
		{
			warmup: 1,
			runWorker: async ({ outputPath, phase, sampleIndex }) => {
				phases.push(phase);
				outputPaths.push(outputPath);
				if (outputPath) {
					await fs.writeFile(outputPath, 'module.exports=1;', 'utf8');
				}
				return {
					time: phase === 'warmup' ? 50 : measuredTimes[sampleIndex],
					minifiedBytes: 17,
					outputHash: 'samehash1234',
					maxRSS: 4096 + sampleIndex,
				};
			},
			runValidate: async () => {
				validationCalls += 1;
				return undefined;
			},
		},
	);

	expect('error' in success).toBe(false);
	expect(phases).toStrictEqual(['warmup', 'measured', 'measured', 'measured', 'measured', 'measured']);
	// Output file is written only on sample 1, and post-validation runs only once
	expect(outputPaths[0]).toBeUndefined();
	expect(outputPaths[1]).toBeDefined();
	expect(outputPaths.slice(2)).toStrictEqual([undefined, undefined, undefined, undefined]);
	expect(validationCalls).toBe(1);

	if (!('error' in success)) {
		expect(success.data.time).toBe(12);
		expect(success.data.medianTime).toBe(12);
		expect(success.data.iqrTime).toBe(3);
		expect(success.data.minTime).toBe(10);
		expect(success.data.maxTime).toBe(100);
		expect(success.data.samples).toStrictEqual(measuredTimes);
		expect(success.data.warmupRuns).toBe(1);
		expect(success.data.maxRSS).toBe(4100);
		expect(success.data.brotliBytes).toBeGreaterThan(0);
		expect(success.data.zstdBytes).toBeGreaterThan(0);
		expect(success.data.runs).toBe(5);
	}

	// Non-deterministic output across samples fails loudly with stage: 'determinism'
	const nonDeterministic = await benchmarkAverage(
		'react',
		'esbuild.ts',
		'default',
		3,
		{
			warmup: 0,
			skipPostValidation: true,
			runWorker: async ({ outputPath, sampleIndex }) => {
				if (outputPath) {
					await fs.writeFile(outputPath, 'module.exports=1;', 'utf8');
				}
				return {
					time: 5,
					minifiedBytes: 17,
					outputHash: sampleIndex === 0 ? 'hash_sample_1' : 'hash_sample_2',
					maxRSS: 1024,
				};
			},
		},
	);
	assert.ok('error' in nonDeterministic);
	expect(nonDeterministic.error.stage).toBe('determinism');
	expect(nonDeterministic.error.failedSample).toBe('sample 2/3');

	// Mid-run glitch notes which sample failed and how many succeeded beforehand
	const midRunGlitch = await benchmarkAverage(
		'react',
		'esbuild.ts',
		'default',
		3,
		{
			warmup: 0,
			skipPostValidation: true,
			runWorker: async ({ outputPath, sampleIndex }) => {
				if (sampleIndex === 1) {
					return {
						error: {
							stage: 'minification',
							message: 'transient crash',
						},
					};
				}
				if (outputPath) {
					await fs.writeFile(outputPath, 'module.exports=1;', 'utf8');
				}
				return {
					time: 5,
					minifiedBytes: 17,
					outputHash: 'stablehash',
					maxRSS: 1024,
				};
			},
		},
	);
	assert.ok('error' in midRunGlitch);
	expect(midRunGlitch.error.failedSample).toBe('sample 2/3');
	expect(midRunGlitch.error.message).toContain('sample 2/3 failed (after 1 succeeded)');
	expect(midRunGlitch.error.message).toContain('transient crash');
}, 10_000);
