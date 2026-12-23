import {
	getSize,
	getGzipSize,
	getBrotliSize,
	getZstdSize,
} from '@minification-benchmarks/utils/get-size.ts';
import type {
	BenchmarkData,
	BenchmarkResultSuccess,
	BenchmarkError,
} from '../types.ts';
import type { Minified } from './types.ts';

export const formatBenchmarkError = (
	thrown: unknown,
	stage?: string,
): BenchmarkError['error'] => {
	let error: BenchmarkError['error'];
	if (thrown instanceof Error) {
		const cwd = process.cwd();
		error = {
			message: thrown.message.replaceAll(cwd, ''),
			stack: thrown.stack?.replaceAll(cwd, ''),
		};
	} else {
		error = {
			message: JSON.stringify(thrown),
		};
	}

	if (stage) {
		error.stage = stage;
	}

	return error;
};

export const logResult = (
	minified: Minified,
) => {
	const data: BenchmarkData = {
		minifiedBytes: minified.minifiedBytes ?? getSize(minified.code),
		minzippedBytes: minified.minzippedBytes ?? getGzipSize(minified.code),
		brotliBytes: minified.brotliBytes ?? getBrotliSize(minified.code),
		zstdBytes: minified.zstdBytes ?? getZstdSize(minified.code),
		time: minified.time,
	};
	if (minified.maxRSS !== undefined) {
		data.maxRSS = minified.maxRSS;
	}
	const stringified: BenchmarkResultSuccess = { data };
	// eslint-disable-next-line no-console
	console.log(`\n${JSON.stringify(stringified)}`);
};

export const logError = (
	thrown: unknown,
	stage?: string,
): never => {
	const error = formatBenchmarkError(thrown, stage);
	const stringified: BenchmarkError = { error };
	// eslint-disable-next-line no-console
	console.error(`\n${JSON.stringify(stringified)}`);
	process.exit(1);
};
