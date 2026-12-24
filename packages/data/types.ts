import type { BenchmarkResultWithRuns } from '@minification-benchmarks/bench/types.ts';

export type RunnerMetadata = {
	cpuModel: string;
	cpuCores: number;
	platform: string;
	arch: string;
	node: string;
	timestamp: string;
};

export type Minifier<Result = BenchmarkResultWithRuns> = {
	minifierPath: string;
	version: string;
	configHash: string;
	benchHarnessHash?: string;
	node: string;
	result: Result;
};

export type Artifact = {
	package?: string;
	format?: 'cjs' | 'esm';
	version: string;
	filePath: string;
	size: number;
	gzipSize: number;
	brotliSize?: number;
	zstdSize?: number;
	artifactContentHash?: string;
	testFileHash?: string;
	runner?: RunnerMetadata;
	minified: {
		[minifierName: string]: Minifier;
	};
};

export type Data = {
	[artifact: string]: Artifact;
};
