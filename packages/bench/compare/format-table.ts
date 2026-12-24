import type { CompareEntryResult } from './run-compare.ts';

export const formatBytes = (bytes: number): string => {
	if (bytes < 1000) {
		return `${bytes} B`;
	}
	if (bytes < 1_000_000) {
		return `${(bytes / 1000).toFixed(2)} KB`;
	}
	return `${(bytes / 1_000_000).toFixed(2)} MB`;
};

export const formatMs = (ms: number): string => {
	if (ms < 1) {
		return `${ms.toFixed(2)}ms`;
	}
	if (ms < 100) {
		return `${ms.toFixed(1)}ms`;
	}
	if (ms < 1000) {
		return `${Math.round(ms)}ms`;
	}
	return `${(ms / 1000).toFixed(2)}s`;
};

const formatOverhead = (baseMs: number, sourcemapMs: number): string => {
	if (baseMs === 0) {
		return '-';
	}
	const percent = ((sourcemapMs - baseMs) / baseMs) * 100;
	const sign = percent >= 0 ? '+' : '';
	return `${sign}${percent.toFixed(1)}%`;
};

const resolveBaselineTime = (
	entries: readonly CompareEntryResult[],
	preferredBaseline?: string,
) => {
	if (preferredBaseline) {
		const matched = entries.find(entry => (
			entry.minifier === preferredBaseline && 'data' in entry.result
		));
		if (matched && 'data' in matched.result) {
			return {
				name: matched.minifier,
				time: matched.result.data.medianTime ?? matched.result.data.time,
			};
		}
	}

	const firstSuccess = entries.find(entry => 'data' in entry.result);
	if (firstSuccess && 'data' in firstSuccess.result) {
		return {
			name: firstSuccess.minifier,
			time: firstSuccess.result.data.medianTime ?? firstSuccess.result.data.time,
		};
	}

	return undefined;
};

const buildSourcemapCells = (
	entry: CompareEntryResult,
	baseMedian?: number,
): string[] => {
	const { sourcemap } = entry;
	if (!sourcemap) {
		return [];
	}
	if (!sourcemap.supported) {
		return ['n/a', 'n/a', 'n/a'];
	}
	if ('error' in sourcemap) {
		return ['ERR', sourcemap.error.stage ?? sourcemap.error.message.slice(0, 16), '-'];
	}
	return [
		formatBytes(sourcemap.mapBytes),
		formatMs(sourcemap.medianTime),
		baseMedian === undefined ? '-' : formatOverhead(baseMedian, sourcemap.medianTime),
	];
};

const buildErrorRow = (
	entry: CompareEntryResult,
	includeSourcemap: boolean,
) => {
	if (!('error' in entry.result)) {
		return undefined;
	}
	const label = entry.result.error.message === 'timeout'
		? 'TIMEOUT'
		: `ERR (${entry.result.error.stage ?? 'failed'})`;
	return [
		entry.minifier,
		label,
		'-',
		'-',
		'-',
		'-',
		'-',
		'-',
		'-',
		...(includeSourcemap ? buildSourcemapCells(entry) : []),
	];
};

const formatOptionalBytes = (value: number | undefined) => (
	value === undefined ? '-' : formatBytes(value)
);

const buildRow = (
	entry: CompareEntryResult,
	baselineTime: number | undefined,
	includeSourcemap: boolean,
): string[] => {
	const errorRow = buildErrorRow(entry, includeSourcemap);
	if (errorRow || 'error' in entry.result) {
		return errorRow!;
	}

	const { data } = entry.result;
	const median = data.medianTime ?? data.time;
	const iqr = data.iqrTime ?? 0;
	const speedup = baselineTime && median > 0
		? `${(baselineTime / median).toFixed(2)}x`
		: '-';
	const peakRss = data.maxRSS === undefined ? 'n/a (subprocess)' : formatBytes(data.maxRSS * 1024);

	return [
		entry.minifier,
		formatBytes(data.minifiedBytes),
		formatBytes(data.minzippedBytes),
		formatOptionalBytes(data.brotliBytes),
		formatOptionalBytes(data.zstdBytes),
		formatMs(median),
		formatMs(iqr),
		speedup,
		peakRss,
		...(includeSourcemap ? buildSourcemapCells(entry, median) : []),
	];
};

const renderAlignedTable = (headers: string[], rows: string[][]) => {
	const widths = headers.map((header, columnIndex) => Math.max(
		header.length,
		...rows.map(row => (row[columnIndex] ?? '').length),
	));

	const formatLine = (cells: string[]) => `| ${
		cells.map((cell, columnIndex) => (
			columnIndex === 0
				? cell.padEnd(widths[columnIndex])
				: cell.padStart(widths[columnIndex])
		)).join(' | ')
	} |`;

	const separator = `| ${
		widths.map((width, columnIndex) => (
			columnIndex === 0
				? '-'.repeat(width)
				: `${'-'.repeat(Math.max(1, width - 1))}:`
		)).join(' | ')
	} |`;

	return [
		formatLine(headers),
		separator,
		...rows.map(formatLine),
	].join('\n');
};

export const formatCompareTable = (
	entries: readonly CompareEntryResult[],
	options: {
		includeSourcemap: boolean;
		baseline?: string;
	},
) => {
	const baseline = resolveBaselineTime(entries, options.baseline);
	const headers = [
		'Minifier',
		'Raw',
		'Gzip',
		'Brotli',
		'Zstd',
		'Median',
		'IQR',
		'Speedup',
		'Peak RSS',
		...(options.includeSourcemap ? ['Map', 'SM Median', 'SM Overhead'] : []),
	];
	const rows = entries.map(entry => buildRow(entry, baseline?.time, options.includeSourcemap));
	const table = renderAlignedTable(headers, rows);
	const footnote = baseline
		? `\nBaseline: ${baseline.name} (1.00x; >1.00x is faster)`
		: '';
	return `${table}${footnote}\nPeak RSS: RUSAGE_SELF measures the Node worker, not its subprocesses. Only in-process minifiers report memory.`;
};
