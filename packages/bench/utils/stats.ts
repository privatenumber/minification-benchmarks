import type { BenchmarkError } from '../types.ts';

export type TimeStats = {
	median: number;
	mean: number;
	iqr: number;
	q1: number;
	q3: number;
	min: number;
	max: number;
};

// Standard R-7 linear-interpolated quantile on an ascending sorted array
const quantile = (
	sorted: readonly number[],
	probability: number,
): number => {
	if (sorted.length === 1) {
		return sorted[0];
	}
	const position = (sorted.length - 1) * probability;
	const lower = Math.floor(position);
	const upper = Math.ceil(position);
	const weight = position - lower;
	return sorted[lower] + ((sorted[upper] - sorted[lower]) * weight);
};

export const computeTimeStats = (
	samples: readonly number[],
): TimeStats => {
	if (samples.length === 0) {
		throw new Error('Cannot compute time statistics for an empty sample set');
	}

	const sorted = samples.toSorted((a, b) => a - b);
	const sum = sorted.reduce((total, value) => total + value, 0);
	const q1 = quantile(sorted, 0.25);
	const median = quantile(sorted, 0.5);
	const q3 = quantile(sorted, 0.75);

	return {
		median,
		mean: sum / sorted.length,
		iqr: q3 - q1,
		q1,
		q3,
		min: sorted[0],
		max: sorted.at(-1)!,
	};
};

export const getPeakRss = (samples: readonly { maxRSS?: number }[]) => {
	let peak: number | undefined;
	for (const { maxRSS } of samples) {
		if (maxRSS === undefined) {
			return undefined;
		}
		peak = Math.max(peak ?? 0, maxRSS);
	}
	return peak;
};

export type DeterminismSample = {
	minifiedBytes: number;
	minzippedBytes?: number;
	outputHash?: string;
};

const compareDeterminismSample = (
	reference: DeterminismSample,
	sample: DeterminismSample,
	sampleLabel: string,
): BenchmarkError | undefined => {
	if (sample.minifiedBytes !== reference.minifiedBytes) {
		return {
			error: {
				stage: 'determinism',
				failedSample: sampleLabel,
				message: `Non-deterministic output on ${sampleLabel}: expected ${reference.minifiedBytes} minified bytes, got ${sample.minifiedBytes}`,
			},
		};
	}

	if (
		reference.minzippedBytes !== undefined
		&& sample.minzippedBytes !== undefined
		&& sample.minzippedBytes !== reference.minzippedBytes
	) {
		return {
			error: {
				stage: 'determinism',
				failedSample: sampleLabel,
				message: `Non-deterministic output on ${sampleLabel}: expected ${reference.minzippedBytes} gzipped bytes, got ${sample.minzippedBytes}`,
			},
		};
	}

	if (
		reference.outputHash !== undefined
		&& sample.outputHash !== undefined
		&& sample.outputHash !== reference.outputHash
	) {
		return {
			error: {
				stage: 'determinism',
				failedSample: sampleLabel,
				message: `Non-deterministic output on ${sampleLabel}: expected sha256:${reference.outputHash.slice(0, 12)}, got sha256:${sample.outputHash.slice(0, 12)}`,
			},
		};
	}

	return undefined;
};

export const checkDeterminism = (
	samples: readonly DeterminismSample[],
	totalSamples = samples.length,
): BenchmarkError | undefined => {
	if (samples.length <= 1) {
		return undefined;
	}

	const reference = samples[0];
	for (let index = 1; index < samples.length; index += 1) {
		const mismatch = compareDeterminismSample(
			reference,
			samples[index],
			`sample ${index + 1}/${totalSamples}`,
		);
		if (mismatch) {
			return mismatch;
		}
	}

	return undefined;
};
