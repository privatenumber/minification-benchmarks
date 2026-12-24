// Result for a minifier benchmark given a file
export type BenchmarkData = {
	minifiedBytes: number;
	minzippedBytes: number;
	brotliBytes?: number;
	zstdBytes?: number;
	time: number;
	medianTime?: number;
	meanTime?: number;
	iqrTime?: number;
	minTime?: number;
	maxTime?: number;
	samples?: number[];
	warmupRuns?: number;
	// Peak worker RSS in KiB, only for in-process engines (RUSAGE_SELF excludes child processes).
	maxRSS?: number;
};

export type BenchmarkResultSuccess<Extended = unknown> = {
	data: BenchmarkData & Extended;
};

export type BenchmarkError = {
	error: {
		message: string;
		stack?: string;
		stage?: string;
		failedSample?: string;
	};
};

export type BenchmarkResult<Extended = unknown> = (
	BenchmarkResultSuccess<Extended>
	| BenchmarkError
);

export type BenchmarkResultSuccessWithRuns = BenchmarkResultSuccess<{ runs: number }>;
export type BenchmarkResultWithRuns = BenchmarkResult<{ runs: number }>;
