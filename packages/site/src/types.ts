export type SizeMetric = 'minzipped' | 'minified' | 'brotli' | 'zstd';

export type RuntimeGroup = 'native' | 'managed';

export type ColorResolver = (minifier: MinifierMetadata | undefined) => string;

export type MinifierMetadata = {
	name: string;
	shortName: string;
	version: string;
	minifierPath: string;
	node: string;
	language: string;
	runtimeGroup: RuntimeGroup;
	url: string;
	sourceUrl: string;
	colorLight: string;
	colorDark: string;
	dashed?: boolean;
};

export type BenchmarkErrorSummary = {
	message: string;
	stage?: string;
	isTimeout: boolean;
};

export type BenchmarkSuccessSummary = {
	minifiedBytes: number;
	minzippedBytes: number;
	brotliBytes?: number;
	zstdBytes?: number;
	time: number;
	medianTime?: number;
	iqrTime?: number;
	runs?: number;
};

export type MinifierArtifactResult = {
	version: string;
	data?: BenchmarkSuccessSummary;
	error?: BenchmarkErrorSummary;
};

export type ArtifactFormat = 'cjs' | 'esm';
export type FormatFilter = 'all' | ArtifactFormat;

export type SiteArtifact = {
	name: string;
	format: ArtifactFormat;
	version: string;
	filePath: string;
	size: number;
	gzipSize: number;
	brotliSize?: number;
	zstdSize?: number;
	npmUrl: string;
	sourceUrl: string;
	results: Record<string, MinifierArtifactResult>;
};

export type HistoryPoint = {
	date: string;
	commit: string;
	version: string;
	node?: string;
	passed: number;
	minifiedBytes: number;
	minzippedBytes: number;
	brotliBytes?: number;
	zstdBytes?: number;
	originalMinzippedBytes: number;
	artifactVersion?: string;
	time: number;
};

export type HistorySeries = Record<string, HistoryPoint[]>;

export type HistoryMetadata = {
	baselineArtifacts: string[];
	rawPoints: number;
	isShallow: boolean;
	commitsAnalyzed: number;
	firstDate: string;
	lastDate: string;
	totalPoints: number;
};

export type SiteData = {
	generatedAt: string;
	dataCommit: string | null;
	dataUpdatedAt: string | null;
	nodeVersion: string;
	availableMetrics: SizeMetric[];
	totalOriginalBytes: {
		minified: number;
		minzipped: number;
		brotli?: number;
		zstd?: number;
	};
	artifacts: SiteArtifact[];
	minifiers: MinifierMetadata[];
	history: HistorySeries;
	historyMeta: HistoryMetadata;
};
