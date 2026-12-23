import assert from 'node:assert/strict';
import { expect, test } from 'manten';
import { loadArtifact } from '@minification-benchmarks/artifacts';
import {
	getSize,
	getGzipSize,
	getBrotliSize,
	getZstdSize,
} from '@minification-benchmarks/utils/get-size.ts';
import { checkDeterminism, computeTimeStats } from '../../utils/stats.ts';

test('computeTimeStats calculates exact median, mean, quartiles, and IQR', () => {
	const oddInput = [50, 10, 30, 40, 20];
	const oddStats = computeTimeStats(oddInput);
	// Does not mutate caller array
	expect(oddInput).toStrictEqual([50, 10, 30, 40, 20]);
	expect(oddStats).toStrictEqual({
		median: 30,
		mean: 30,
		q1: 20,
		q3: 40,
		iqr: 20,
		min: 10,
		max: 50,
	});

	const evenStats = computeTimeStats([40, 10, 30, 20]);
	expect(evenStats).toStrictEqual({
		median: 25,
		mean: 25,
		q1: 17.5,
		q3: 32.5,
		iqr: 15,
		min: 10,
		max: 40,
	});

	const singleStats = computeTimeStats([12.5]);
	expect(singleStats).toStrictEqual({
		median: 12.5,
		mean: 12.5,
		q1: 12.5,
		q3: 12.5,
		iqr: 0,
		min: 12.5,
		max: 12.5,
	});

	// Median resists extreme single-sample spikes that distort mean
	const outlierStats = computeTimeStats([10, 11, 10.5, 11.5, 500]);
	expect(outlierStats.median).toBe(11);
	expect(outlierStats.iqr).toBe(1);
	expect(outlierStats.mean).toBeGreaterThan(100);

	assert.throws(() => computeTimeStats([]));
});

test('checkDeterminism passes identical samples and detects byte/gzip/hash drift', () => {
	expect(checkDeterminism([
		{
			minifiedBytes: 100,
			minzippedBytes: 40,
			outputHash: 'aaaaaaaaaaaa',
		},
		{
			minifiedBytes: 100,
			minzippedBytes: 40,
			outputHash: 'aaaaaaaaaaaa',
		},
	])).toBeUndefined();

	const bytesDrift = checkDeterminism([
		{
			minifiedBytes: 100,
			outputHash: 'aaaaaaaaaaaa',
		},
		{
			minifiedBytes: 101,
			outputHash: 'bbbbbbbbbbbb',
		},
	]);
	assert.ok(bytesDrift);
	expect(bytesDrift.error.stage).toBe('determinism');
	expect(bytesDrift.error.failedSample).toBe('sample 2/2');
	expect(bytesDrift.error.message).toContain('100 minified bytes');
	expect(bytesDrift.error.message).toContain('101');

	const gzipDrift = checkDeterminism([
		{
			minifiedBytes: 100,
			minzippedBytes: 40,
		},
		{
			minifiedBytes: 100,
			minzippedBytes: 42,
		},
	]);
	assert.ok(gzipDrift);
	expect(gzipDrift.error.stage).toBe('determinism');
	expect(gzipDrift.error.message).toContain('40 gzipped bytes');

	const hashDrift = checkDeterminism([
		{
			minifiedBytes: 100,
			outputHash: '111111111111',
		},
		{
			minifiedBytes: 100,
			outputHash: '111111111111',
		},
		{
			minifiedBytes: 100,
			outputHash: '222222222222',
		},
	]);
	assert.ok(hashDrift);
	expect(hashDrift.error.stage).toBe('determinism');
	expect(hashDrift.error.failedSample).toBe('sample 3/3');
	expect(hashDrift.error.message).toContain('sha256:111111111111');
	expect(hashDrift.error.message).toContain('sha256:222222222222');
});

test('getBrotliSize and getZstdSize compress JS deterministically', async () => {
	const artifact = await loadArtifact('react');
	const raw = getSize(artifact.code);
	const gzip = getGzipSize(artifact.code);
	const brotli = getBrotliSize(artifact.code);
	const zstd = getZstdSize(artifact.code);

	expect(brotli).toBeGreaterThan(0);
	expect(zstd).toBeGreaterThan(0);
	expect(brotli).toBeLessThan(raw);
	expect(zstd).toBeLessThan(raw);
	// On realistic JS like React, Brotli q6 and Zstd l11 both beat gzip-9
	expect(brotli).toBeLessThan(gzip);
	expect(zstd).toBeLessThan(gzip);

	// Deterministic across repeated calls and Buffer inputs
	const buffer = Buffer.from(artifact.code, 'utf8');
	expect(getBrotliSize(buffer)).toBe(brotli);
	expect(getZstdSize(buffer)).toBe(zstd);

	// Lazy artifact getters match direct helper calls
	expect(artifact.gzipSize).toBe(gzip);
	expect(artifact.brotliSize).toBe(brotli);
	expect(artifact.zstdSize).toBe(zstd);
	expect(artifact.contentHash).toMatch(/^[a-f0-9]{10}$/);
	expect(artifact.testFileHash).toMatch(/^[a-f0-9]{10}$/);

	// Empty inputs do not throw
	expect(getBrotliSize('')).toBeGreaterThan(0);
	expect(getZstdSize('')).toBeGreaterThan(0);
}, 10_000);
