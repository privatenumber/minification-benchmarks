export type Minified = {
	code: string;
	time: number;
	minifiedBytes?: number;
	minzippedBytes?: number;
	brotliBytes?: number;
	zstdBytes?: number;
	maxRSS?: number;
};
