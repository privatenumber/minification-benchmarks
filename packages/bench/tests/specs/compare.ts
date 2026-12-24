import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import spawn from 'nano-spawn';
import { expect, test } from 'manten';
import { getMinifier } from '@minification-benchmarks/minifiers';
import { minifyWithSourcemap } from '../../compare/sourcemap-minifiers.ts';

const compareCliPath = fileURLToPath(new URL('../../compare/cli.ts', import.meta.url));

test('sourcemap generation preserves the configured minifier output', async () => {
	const input = {
		code: '"use strict";function f(x){return x===null||x===undefined?undefined:x.bar}module.exports=["日本語",f];',
		filePath: 'sample.js',
	};
	for (const name of ['esbuild', 'swc', 'terser', 'uglify-js']) {
		const minifier = await getMinifier(name);
		await minifier.setup?.();
		try {
			for (const [instance, minify] of Object.entries(minifier.instances)) {
				const mapped = await minifyWithSourcemap(minifier.name, instance, input);
				expect(mapped.code).toBe(await minify(input));
				expect(JSON.parse(mapped.map)).toMatchObject({ version: 3 });
			}
		} finally {
			await minifier.teardown?.();
		}
	}
});

test('bench-compare CLI runs cold A/B comparison with JSON output', async ({ signal }) => {
	const { stdout } = await spawn(
		process.execPath,
		[
			compareCliPath,
			'--minifiers',
			'esbuild,oxc-minify',
			'--artifacts',
			'moment',
			'--runs',
			'2',
			'--warmup',
			'1',
			'--json',
		],
		{ signal },
	);

	const parsed = JSON.parse(stdout) as {
		mode: string;
		runs: number;
		warmup: number;
		runner: {
			cpuModel: string;
			node: string;
		};
		artifacts: {
			moment: {
				size: number;
				gzipSize: number;
				brotliSize: number;
				zstdSize: number;
				results: {
					minifier: string;
					result: {
						data: {
							minifiedBytes: number;
							minzippedBytes: number;
							brotliBytes: number;
							zstdBytes: number;
							medianTime: number;
							iqrTime: number;
							maxRSS?: number;
							samples: number[];
						};
					};
				}[];
			};
		};
	};

	expect(parsed.mode).toBe('cold');
	expect(parsed.runs).toBe(2);
	expect(parsed.warmup).toBe(1);
	expect(parsed.runner.node).toBe(process.version);

	const { moment } = parsed.artifacts;
	expect(moment.brotliSize).toBeGreaterThan(0);
	expect(moment.zstdSize).toBeGreaterThan(0);
	expect(moment.results.map(entry => entry.minifier)).toStrictEqual(['esbuild', 'oxc-minify']);

	for (const entry of moment.results) {
		assert.ok('data' in entry.result);
		expect(entry.result.data.minifiedBytes).toBeGreaterThan(0);
		expect(entry.result.data.minzippedBytes).toBeGreaterThan(0);
		expect(entry.result.data.brotliBytes).toBeGreaterThan(0);
		expect(entry.result.data.zstdBytes).toBeGreaterThan(0);
		expect(entry.result.data.medianTime).toBeGreaterThan(0);
		expect(entry.result.data.iqrTime).toBeGreaterThanOrEqual(0);
		if (entry.minifier === 'esbuild') {
			expect(entry.result.data.maxRSS).toBeUndefined();
		} else {
			expect(entry.result.data.maxRSS).toBeGreaterThan(0);
		}
		expect(entry.result.data.samples.length).toBe(2);
	}
}, 20_000);

test('bench-compare CLI supports warm mode, sourcemap overhead, and formatted tables', async ({ signal }) => {
	const { stdout: warmJson } = await spawn(
		process.execPath,
		[
			compareCliPath,
			'--minifiers',
			'esbuild,oxc-minify',
			'--artifacts',
			'moment',
			'--runs',
			'2',
			'--warm',
			'--sourcemap',
			'--json',
		],
		{ signal },
	);

	const parsed = JSON.parse(warmJson) as {
		mode: string;
		warmup: number;
		sourcemap: boolean;
		artifacts: {
			moment: {
				results: {
					minifier: string;
					result: { data: { maxRSS?: number } };
					sourcemap?: {
						supported: boolean;
						maxRSS?: number;
						mapBytes?: number;
						mapGzipBytes?: number;
						medianTime?: number;
					};
				}[];
			};
		};
	};

	expect(parsed.mode).toBe('warm');
	expect(parsed.warmup).toBe(1);
	expect(parsed.sourcemap).toBe(true);
	for (const entry of parsed.artifacts.moment.results) {
		assert.ok(entry.sourcemap?.supported);
		expect(entry.sourcemap.mapBytes).toBeGreaterThan(0);
		expect(entry.sourcemap.mapGzipBytes).toBeGreaterThan(0);
		expect(entry.sourcemap.medianTime).toBeGreaterThan(0);
		for (const result of [entry.result.data, entry.sourcemap]) {
			if (entry.minifier === 'esbuild') {
				expect(result.maxRSS).toBeUndefined();
			} else {
				expect(result.maxRSS).toBeGreaterThan(0);
			}
		}
	}

	const { stdout: tableOutput } = await spawn(
		process.execPath,
		[
			compareCliPath,
			'--minifiers',
			'esbuild,oxc-minify',
			'--artifacts',
			'moment',
			'--runs',
			'2',
		],
		{ signal },
	);

	expect(tableOutput).toContain('Artifact: moment');
	expect(tableOutput).toContain('| Minifier');
	expect(tableOutput).toContain('Brotli');
	expect(tableOutput).toContain('Zstd');
	expect(tableOutput).toContain('Median');
	expect(tableOutput).toContain('IQR');
	expect(tableOutput).toContain('Speedup');
	expect(tableOutput).toContain('Peak RSS');
	expect(tableOutput).toContain('[cold | 2 runs, 0 warmup]');
	expect(tableOutput).toMatch(/esbuild .*n\/a \(subprocess\)/);
	expect(tableOutput).toContain('RUSAGE_SELF');
	expect(tableOutput).toContain('Baseline: esbuild');
}, 20_000);
