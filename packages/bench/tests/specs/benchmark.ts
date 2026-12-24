import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, test } from 'manten';
import { createFixture } from 'fs-fixture';
import {
	getBenchHarnessHash,
	getData,
	getRunnerMetadata,
	hasMatchingInputs,
	hasResults,
} from '@minification-benchmarks/data';
import { loadArtifact } from '@minification-benchmarks/artifacts';
import { getMinifier } from '@minification-benchmarks/minifiers';
import { Artifact } from '@minification-benchmarks/artifacts/utils/artifact.ts';
import { SubprocessError } from 'nano-spawn';
import type { BenchmarkResult } from '../../types.ts';
import { parseBenchmarkProcessResult, runBenchmarkProcess } from '../../benchmark-all/benchmark.ts';
import { formatBenchmarkError } from '../../benchmark/log.ts';
import { runNode } from '../utils/run-node.ts';

const successResult: BenchmarkResult = {
	data: {
		minifiedBytes: 10,
		minzippedBytes: 8,
		time: 1,
	},
};

test('importing the data package needs neither the saved results nor the benchmark harness', async ({ signal }) => {
	const dataModule = new URL('../../../data/index.ts', import.meta.url);
	await runNode(`
		import fs from 'node:fs';
		import { syncBuiltinESMExports } from 'node:module';
		const guard = read => (path, ...args) => {
			if (String(path).endsWith('/data.json') || String(path).includes('/bench/benchmark/')) {
				throw new Error('Unexpected read: ' + path);
			}
			return read(path, ...args);
		};
		fs.readFileSync = guard(fs.readFileSync);
		fs.promises.readFile = guard(fs.promises.readFile);
		syncBuiltinESMExports();
		await import(${JSON.stringify(dataModule.href)});
	`, signal);
});

test('bounds verbose errors and stacks without splitting UTF-8 or losing the summary', async ({ signal }) => {
	const message = `first diagnostic\n${'𠮷'.repeat(40_000)}\nlast diagnostic`;
	const error = formatBenchmarkError(new Error(message), 'minification');
	expect(error.stage).toBe('minification');
	expect(error.message.startsWith('first diagnostic')).toBe(true);
	expect(error.message.endsWith('last diagnostic')).toBe(true);
	expect(error.stack).toContain('at ');
	expect(error.stack).not.toContain('first diagnostic');
	const customStack = new Error('short message');
	customStack.stack = message;
	for (const field of [
		error.message,
		formatBenchmarkError(customStack).stack!,
		formatBenchmarkError(message).message,
	]) {
		expect(Buffer.byteLength(field)).toBeLessThanOrEqual(4096);
		expect(field).toMatch(/\d+ bytes omitted/);
		expect(field).not.toContain('\uFFFD');
	}

	const logPath = new URL('../../benchmark/log.ts', import.meta.url).href;
	const child = await runNode(String.raw`
		import { logError } from ${JSON.stringify(logPath)};
		logError(new Error('first diagnostic\n' + '𠮷'.repeat(40_000) + '\nlast diagnostic'), 'minification');
	`, signal).catch(error_ => error_ as SubprocessError);
	const parsed = parseBenchmarkProcessResult(child);
	assert.ok('error' in parsed);
	expect(parsed.error.message).toBe(error.message);
	expect(Buffer.byteLength(JSON.stringify(parsed))).toBeLessThan(5 * 1024);
});

test('cache requires current Node, hashes, runs, and a successful result', async () => {
	const artifact = await loadArtifact('react');
	const minifier = await getMinifier('esbuild');
	const data = getData();
	const benchHarnessHash = getBenchHarnessHash();
	const original = data[artifact.name];
	try {
		data[artifact.name] = {
			version: artifact.packageJson.version!,
			filePath: artifact.filePath,
			size: artifact.size,
			gzipSize: artifact.gzipSize,
			brotliSize: artifact.brotliSize,
			zstdSize: artifact.zstdSize,
			artifactContentHash: artifact.contentHash,
			testFileHash: artifact.testFileHash,
			runner: getRunnerMetadata(),
			minified: {
				[minifier.name]: {
					minifierPath: minifier.minifierPath!,
					version: minifier.meta.version,
					configHash: minifier.configHash!,
					benchHarnessHash,
					node: process.version,
					result: { error: { message: 'protocol failure' } },
				},
			},
		};
		const cachedArtifact = data[artifact.name];
		const cached = cachedArtifact.minified[minifier.name];

		// Error results invalidate hasResults, while hasMatchingInputs recognizes unchanged inputs
		expect(hasResults(artifact, minifier, 'default')).toBe(false);
		expect(hasMatchingInputs(artifact, minifier, 'default', { runs: 2 })).toBe(true);

		cached.result = { error: { message: 'timeout' } };
		expect(hasResults(artifact, minifier, 'default')).toBe(false);
		cached.result = {
			error: {
				message: 'failed',
				stage: 'minification',
			},
		};
		expect(hasResults(artifact, minifier, 'default')).toBe(false);

		cached.result = {
			data: {
				...successResult.data,
				runs: 5,
				warmupRuns: 0,
			},
		};
		expect(hasResults(artifact, minifier, 'default', { runs: 5 })).toBe(true);
		expect(hasMatchingInputs(artifact, minifier, 'default', { runs: 5 })).toBe(true);

		// Legacy entries without a format are CJS only.
		cachedArtifact.format = 'esm';
		expect(hasResults(artifact, minifier, 'default')).toBe(false);
		expect(hasMatchingInputs(artifact, minifier, 'default')).toBe(false);
		cachedArtifact.format = 'cjs';
		expect(hasResults(artifact, minifier, 'default')).toBe(true);
		expect(hasMatchingInputs(artifact, minifier, 'default')).toBe(true);

		cachedArtifact.package = 'different-package';
		expect(hasResults(artifact, minifier, 'default')).toBe(false);
		expect(hasMatchingInputs(artifact, minifier, 'default')).toBe(false);
		cachedArtifact.package = undefined;

		// Sample count (runs) mismatch invalidates cache
		expect(hasResults(artifact, minifier, 'default', { runs: 3 })).toBe(false);
		expect(hasMatchingInputs(artifact, minifier, 'default', { runs: 3 })).toBe(false);

		expect(hasResults(artifact, minifier, 'default', { warmup: 0 })).toBe(true);
		expect(hasResults(artifact, minifier, 'default', { warmup: 1 })).toBe(false);
		expect(hasMatchingInputs(artifact, minifier, 'default', { warmup: 1 })).toBe(false);

		// artifactContentHash invalidation
		cachedArtifact.artifactContentHash = 'stale-hash';
		expect(hasResults(artifact, minifier, 'default', { runs: 5 })).toBe(false);
		cachedArtifact.artifactContentHash = undefined;
		expect(hasResults(artifact, minifier, 'default', { runs: 5 })).toBe(false);
		cachedArtifact.artifactContentHash = artifact.contentHash;
		expect(hasResults(artifact, minifier, 'default', { runs: 5 })).toBe(true);

		// testFileHash invalidation
		cachedArtifact.testFileHash = 'stale-test';
		expect(hasResults(artifact, minifier, 'default', { runs: 5 })).toBe(false);
		cachedArtifact.testFileHash = undefined;
		expect(hasResults(artifact, minifier, 'default', { runs: 5 })).toBe(false);
		cachedArtifact.testFileHash = artifact.testFileHash;
		expect(hasResults(artifact, minifier, 'default', { runs: 5 })).toBe(true);

		// benchHarnessHash invalidation
		cached.benchHarnessHash = 'oldharness';
		expect(hasResults(artifact, minifier, 'default', { runs: 5 })).toBe(false);
		cached.benchHarnessHash = undefined;
		expect(hasResults(artifact, minifier, 'default', { runs: 5 })).toBe(false);
		cached.benchHarnessHash = benchHarnessHash;
		expect(hasResults(artifact, minifier, 'default', { runs: 5 })).toBe(true);

		// Missing runner metadata invalidates consistent input check
		cachedArtifact.runner = undefined;
		expect(hasMatchingInputs(artifact, minifier, 'default', { runs: 5 })).toBe(false);
		cachedArtifact.runner = getRunnerMetadata();

		// Node version invalidation
		cached.node = 'v0.0.0';
		expect(hasResults(artifact, minifier, 'default')).toBe(false);
		cached.node = undefined as unknown as string;
		expect(hasResults(artifact, minifier, 'default')).toBe(false);
	} finally {
		if (original) {
			data[artifact.name] = original;
		} else {
			delete data[artifact.name];
		}
	}
}, 5000);

test('validates an empty string rather than substituting original code', async () => {
	const artifact = new Artifact({
		package: 'example',
		filePath: 'index.js',
	});
	artifact.code = 'module.exports = 1';
	let receivedExports: unknown;
	artifact.loadTest = async () => ({
		run: (exports) => {
			receivedExports = exports;
		},
	});
	await artifact.validate('');
	expect(receivedExports).toStrictEqual({});
}, 5000);

test('importing the DOM helper before React does not keep validation alive', async ({ signal }) => {
	await runNode(`
		import assert from 'node:assert/strict';
		import '@minification-benchmarks/artifacts/utils/dom.ts';
		import { loadArtifact } from '@minification-benchmarks/artifacts';

		assert.equal(typeof window, 'undefined');
		const react = await loadArtifact('react');
		await react.validate();
		const firstDocument = document;
		await react.validate();
		assert.equal(document, firstDocument);
		assert.equal(document.body.innerHTML, '');
	`, signal);
}, 10_000);

test('loads jQuery and Vue 3 in the DOM without putting later React imports in browser mode', async ({ signal }) => {
	await runNode(`
		import assert from 'node:assert/strict';
		import { loadArtifact } from '@minification-benchmarks/artifacts';
		const jquery = await loadArtifact('jquery');
		await jquery.validate();
		assert.equal(typeof window, 'undefined');
		const vue = await loadArtifact('vue3');
		await vue.validate();
		assert.equal(typeof window, 'undefined');
		assert.equal(document.body.innerHTML, '');
		const react = await loadArtifact('react');
		await react.validate();
	`, signal);
}, 10_000);

/* eslint-disable no-console */
test('blocks all console levels during validation and restores them on failure', async () => {
	const artifact = new Artifact({
		package: 'example',
		filePath: 'index.js',
	});
	const originalConsole = {
		log: console.log,
		info: console.info,
		debug: console.debug,
		warn: console.warn,
		error: console.error,
	};
	const seenDuringRun: Record<string, unknown> = {};
	artifact.loadTest = async () => ({
		run: () => {
			seenDuringRun.log = console.log;
			seenDuringRun.info = console.info;
			seenDuringRun.debug = console.debug;
			seenDuringRun.warn = console.warn;
			seenDuringRun.error = console.error;
			throw new Error('boom');
		},
	});
	await expect(artifact.validate('module.exports = 1')).rejects.toThrow('boom');
	expect(seenDuringRun.log).not.toBe(originalConsole.log);
	expect(seenDuringRun.info).not.toBe(originalConsole.info);
	expect(seenDuringRun.debug).not.toBe(originalConsole.debug);
	expect(seenDuringRun.warn).not.toBe(originalConsole.warn);
	expect(seenDuringRun.error).not.toBe(originalConsole.error);
	expect(console.log).toBe(originalConsole.log);
	expect(console.info).toBe(originalConsole.info);
	expect(console.debug).toBe(originalConsole.debug);
	expect(console.warn).toBe(originalConsole.warn);
	expect(console.error).toBe(originalConsole.error);
}, 5000);
/* eslint-enable no-console */

test('parses stdout when a successful benchmark writes to stderr', async ({ signal }) => {
	const processResult = await runNode(
		`console.log('warning {}'); console.log(JSON.stringify(${JSON.stringify(successResult)})); console.log(JSON.stringify({data:{status:'ready'}})); console.log('null'); console.warn('benign warning')`,
		signal,
	);

	expect(parseBenchmarkProcessResult(processResult)).toStrictEqual(successResult);
}, 5000);

test('reports process details when output has no JSON result', async ({ signal }) => {
	const processResult = await runNode(
		'console.log(\'stdout tail\'); console.error(\'stderr tail\'); process.exit(7)',
		signal,
	).catch(error => error as SubprocessError);
	const result = parseBenchmarkProcessResult(processResult);
	expect('error' in result).toBe(true);
	if ('error' in result) {
		expect(result.error.message.includes('exit code: 7')).toBe(true);
		expect(result.error.message.includes('signal: undefined')).toBe(true);
		expect(result.error.message.includes('stdout tail')).toBe(true);
		expect(result.error.message.includes('stderr tail')).toBe(true);
	}
}, 5000);

test('reports a protocol error when a failing process prints null', async ({ signal }) => {
	const processResult = await runNode(
		'console.error("null"); process.exit(1)',
		signal,
	).catch(error => error as SubprocessError);
	const result = parseBenchmarkProcessResult(processResult);
	expect('error' in result).toBe(true);
	if ('error' in result) {
		expect(result.error.message).toContain('Failed to parse JSON result (exit code: 1');
		expect(result.error.message).toContain('null');
	}
}, 5000);

test('rejects malformed benchmark results', async ({ signal }) => {
	const processResult = await runNode(
		'console.error(\'{"error":{}}\'); process.exit(1)',
		signal,
	).catch(error => error as SubprocessError);
	const result = parseBenchmarkProcessResult(processResult);
	assert.ok('error' in result);
	expect(result.error.message).toContain('Failed to parse JSON result (exit code: 1');
}, 5000);

test('failed processes cannot report success', async ({ signal }) => {
	const processResult = await runNode(
		`console.error(JSON.stringify(${JSON.stringify(successResult)})); process.exit(1)`,
		signal,
	).catch(error => error as SubprocessError);
	const result = parseBenchmarkProcessResult(processResult);
	assert.ok('error' in result);
	expect(result.error.message).toContain('exit code: 1');
}, 5000);

test('rejects mixed results and errors with non-string stages', async ({ signal }) => {
	const processResult = await runNode(
		'console.error(JSON.stringify({error:{message:\'valid\'}})); console.error(JSON.stringify({error:{message:\'bad\',stage:1}})); console.error(JSON.stringify({error:{message:\'bad\'},data:{}})); process.exit(1)',
		signal,
	).catch(error => error as SubprocessError);
	expect(parseBenchmarkProcessResult(processResult)).toStrictEqual({ error: { message: 'valid' } });
}, 5000);

test('reports the cause when a child cannot be spawned', async () => {
	const result = await runBenchmarkProcess('/nonexistent/benchmark-command', [], 1000);
	assert.ok('error' in result);
	expect(result.error.message).toContain('ENOENT');
}, 5000);

test('result lines follow output without a trailing newline', async ({ signal }) => {
	const logPath = new URL('../../benchmark/log.ts', import.meta.url).href;
	const success = await runNode(
		`import { logResult } from ${JSON.stringify(logPath)}; process.stdout.write('warning'); logResult({code:'x',time:1})`,
		signal,
	);
	expect(success.stdout.startsWith('warning\n{')).toBe(true);
	const failure = await runNode(
		`import { logError } from ${JSON.stringify(logPath)}; process.stderr.write('warning'); logError(new Error('failed'))`,
		signal,
	).catch(error => error as SubprocessError);
	expect(failure.stderr.startsWith('warning\n{')).toBe(true);
	expect(parseBenchmarkProcessResult(failure)).toMatchObject({ error: { message: 'failed' } });
}, 5000);

test('cleans up descendants after the group leader exits', async () => {
	await using fixture = await createFixture();
	const started = fixture.getPath('started');
	let pid: number | undefined;
	try {
		const parent = `const child = require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {stdio:'ignore'}); require('fs').writeFileSync(${JSON.stringify(started)}, String(child.pid)); console.error(JSON.stringify({error:{message:'failed'}})); process.exit(1)`;
		const result = await runBenchmarkProcess(process.execPath, ['-e', parent], 2000);
		pid = Number(await fixture.readFile('started', 'utf8'));
		expect(result).toStrictEqual({ error: { message: 'failed' } });
		await delay(100);
		assert.throws(() => process.kill(pid!, 0), { code: 'ESRCH' });
	} finally {
		pid ??= Number(await fixture.readFile('started', 'utf8').catch(() => '0'));
		if (pid) {
			try {
				process.kill(pid, 'SIGKILL');
			} catch (error) {
				assert.equal((error as NodeJS.ErrnoException).code, 'ESRCH');
			}
		}
	}
}, 5000);

test('timeout does not wait for escaped descendants holding output pipes', async () => {
	await using fixture = await createFixture();
	const started = fixture.getPath('started');
	let pid: number | undefined;
	try {
		const grandchild = 'setInterval(() => {}, 1000)';
		const parent = `const child = require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(grandchild)}], { detached: true, stdio: ['ignore', 1, 2] }); require('fs').writeFileSync(${JSON.stringify(started)}, String(child.pid)); setInterval(() => {}, 1000)`;
		const start = Date.now();
		const result = await runBenchmarkProcess(process.execPath, ['-e', parent], 700);
		pid = Number(await fixture.readFile('started', 'utf8'));
		expect(result).toStrictEqual({ error: { message: 'timeout' } });
		expect(Date.now() - start).toBeLessThan(2000);
	} finally {
		pid ??= Number(await fixture.readFile('started', 'utf8').catch(() => '0'));
		if (pid) {
			try {
				process.kill(-pid, 'SIGKILL');
			} catch (error) {
				assert.equal((error as NodeJS.ErrnoException).code, 'ESRCH');
			}
		}
	}
}, 5000);

test('timeout kills descendant processes', async () => {
	await using fixture = await createFixture();
	const started = fixture.getPath('started');
	let pid: number | undefined;
	try {
		const grandchild = `require('fs').writeFileSync(${JSON.stringify(started)}, String(process.pid)); setInterval(() => {}, 1000)`;
		const parent = `require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(grandchild)}], { stdio: 'ignore' }); setInterval(() => {}, 1000)`;
		const result = await runBenchmarkProcess(process.execPath, ['-e', parent], 700);
		expect(result).toStrictEqual({ error: { message: 'timeout' } });
		pid = Number(await fixture.readFile('started', 'utf8'));
		await delay(100);
		assert.throws(() => process.kill(pid!, 0), { code: 'ESRCH' });
	} finally {
		if (pid) {
			try {
				process.kill(pid, 'SIGKILL');
			} catch (error) {
				assert.equal((error as NodeJS.ErrnoException).code, 'ESRCH');
			}
		}
	}
}, 5000);

test('parses stderr when a benchmark process fails', async ({ signal }) => {
	const errorResult: BenchmarkResult = {
		error: {
			message: 'minification failed',
		},
	};
	const processResult = await runNode(
		`console.error(JSON.stringify(${JSON.stringify(errorResult)})); process.exit(1)`,
		signal,
	).catch(error => error as SubprocessError);

	expect(processResult).toBeInstanceOf(SubprocessError);
	expect(parseBenchmarkProcessResult(processResult)).toStrictEqual(errorResult);
}, 5000);
