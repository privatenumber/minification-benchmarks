import { inspect } from 'node:util';
import { truncateDiagnostics } from '@minification-benchmarks/utils/truncate-diagnostics.ts';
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
	const cwd = process.cwd();
	const message = thrown instanceof Error
		? thrown.message
		: inspect(thrown, { maxStringLength: null });
	const error: BenchmarkError['error'] = {
		message: truncateDiagnostics(message.replaceAll(cwd, '')),
	};
	if (thrown instanceof Error && thrown.stack) {
		// V8 prepends the complete diagnostic to the stack, even for multiline compiler errors.
		const header = `${thrown.name}: ${message}`;
		const stack = thrown.stack.startsWith(`${header}\n`)
			? thrown.name + thrown.stack.slice(header.length)
			: thrown.stack;
		error.stack = truncateDiagnostics(stack.replaceAll(cwd, ''));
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
