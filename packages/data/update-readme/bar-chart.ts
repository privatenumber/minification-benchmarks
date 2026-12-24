import QuickChart from 'quickchart-js';
import type { Context } from 'chartjs-plugin-datalabels';
import type { Artifact } from '../types.ts';
import { byteSize } from '../utils/byte-size.ts';
import { SPEED_WEIGHT } from './scoring.ts';
import {
	formatMs,
	formatOverhead,
	formatSpeedRatio,
	getErrorSummary,
	roundTo,
} from './formatting.ts';
import {
	type MinifierWithScore,
	isSuccessful,
	isTimeout,
} from './analyzed-data.ts';

type ThemePalette = {
	text: string;
	muted: string;
	grid: string;
	sizeBar: string;
	speedBar: string;
	errorText: string;
};

type ScoreBarDataset = {
	label: string;
	data: number[];
	backgroundColor: string;
	rowLabels: string[];
	isError: boolean[];
	okColor: string;
	errorColor: string;
};

type QuickChartConfig = Exclude<Parameters<QuickChart['setConfig']>[0], string>;

const lightMode: ThemePalette = {
	text: '#333',
	muted: '#666',
	grid: '#33333326',
	sizeBar: '#3b82f6',
	speedBar: '#f59e0b',
	errorText: '#dc2626',
};

const darkMode: ThemePalette = {
	text: '#f0f6fc',
	muted: '#8b949e',
	grid: '#f0f6fc1a',
	sizeBar: '#60a5fa',
	speedBar: '#fbbf24',
	errorText: '#f87171',
};

const formatRow = (entry: MinifierWithScore) => {
	if (isSuccessful(entry)) {
		return {
			name: entry.minifierName,
			sizeOverhead: roundTo(entry.pctAboveSmallest, 2),
			speedPenalty: roundTo(entry.speedPenalty, 2),
			isError: false,
			label: `${formatOverhead(entry.pctAboveSmallest)} · ${formatSpeedRatio(entry.speedRatio)}`,
		};
	}

	const { result } = entry.minifier;
	const label = 'error' in result
		? (
			isTimeout(result)
				? 'Timed out (>10s)'
				: `Failed (${getErrorSummary(result.error)})`
		)
		: '';

	return {
		name: entry.minifierName,
		sizeOverhead: 0,
		speedPenalty: 0,
		isError: true,
		label,
	};
};

// Serialized by quickchart-js as JS source; must only reference `context`, never outer bindings.
const rowLabelFormatter = (_value: number, context: Context) => {
	const dataset = context.dataset as ScoreBarDataset;
	return dataset.rowLabels[context.dataIndex];
};

const rowLabelColor = (context: Context) => {
	const dataset = context.dataset as ScoreBarDataset;
	return dataset.isError[context.dataIndex] ? dataset.errorColor : dataset.okColor;
};

export const getBarChartConfig = (
	name: string,
	artifact: Artifact,
	minifiedWithScores: MinifierWithScore[],
	isDarkMode = false,
): QuickChartConfig => {
	const colors = isDarkMode ? darkMode : lightMode;
	const successful = minifiedWithScores.filter(isSuccessful);
	const bestMinzipped = successful.length > 0
		? Math.min(...successful.map(entry => entry.minifier.result.data.minzippedBytes))
		: undefined;
	const fastestTime = successful.length > 0
		? Math.min(...successful.map(entry => entry.minifier.result.data.time))
		: undefined;

	const subtitle = bestMinzipped !== undefined && fastestTime !== undefined
		? `Best minzipped: ${byteSize(bestMinzipped)} · Fastest: ${formatMs(fastestTime)} · Original: ${byteSize(artifact.gzipSize)} gzip`
		: `No successful runs · Original: ${byteSize(artifact.gzipSize)} gzip`;

	const rows = minifiedWithScores.map(formatRow);

	const sizeDataset = {
		label: 'Size overhead (+%)',
		data: rows.map(row => row.sizeOverhead),
		backgroundColor: colors.sizeBar,
		datalabels: { display: false },
	};

	const speedDataset: ScoreBarDataset = {
		label: `Speed penalty (${SPEED_WEIGHT} * log2 speed)`,
		data: rows.map(row => row.speedPenalty),
		backgroundColor: colors.speedBar,
		rowLabels: rows.map(row => row.label),
		isError: rows.map(row => row.isError),
		okColor: colors.text,
		errorColor: colors.errorText,
	};

	return {
		type: 'bar',
		data: {
			labels: rows.map(row => row.name),
			datasets: [sizeDataset, speedDataset],
		},
		options: {
			indexAxis: 'y',
			layout: {
				padding: {
					right: 110,
				},
			},
			scales: {
				x: {
					stacked: true,
					min: 0,
					...(successful.length === 0 ? { suggestedMax: 10 } : {}),
					ticks: {
						color: colors.text,
						font: { size: 10 },
					},
					title: {
						display: true,
						text: 'Score (size overhead % + speed penalty, lower is better)',
						color: colors.text,
						font: { size: 12 },
					},
					grid: {
						color: colors.grid,
					},
				},
				y: {
					stacked: true,
					ticks: {
						color: colors.text,
						font: { size: 11 },
					},
					grid: {
						display: false,
					},
				},
			},
			plugins: {
				title: {
					display: true,
					text: `${name} v${artifact.version}`,
					font: { size: 18 },
					color: colors.text,
				},
				subtitle: {
					display: true,
					text: subtitle,
					color: colors.muted,
					font: { size: 11 },
					padding: { bottom: 8 },
				},
				legend: {
					display: true,
					position: 'top',
					labels: {
						color: colors.text,
						boxWidth: 12,
						font: { size: 11 },
					},
				},
				datalabels: {
					anchor: 'end',
					align: 'end',
					offset: 6,
					color: rowLabelColor,
					font: { size: 11 },
					formatter: rowLabelFormatter,
				},
			},
		},
	};
};

export const getBarChartUrl = (
	name: string,
	artifact: Artifact,
	minifiedWithScores: MinifierWithScore[],
	isDarkMode = false,
) => {
	const chartHeight = Math.max(260, 145 + (minifiedWithScores.length * 22));
	const chart = new QuickChart();
	chart.setFormat('svg');
	chart.setWidth(720);
	chart.setHeight(chartHeight);
	chart.setBackgroundColor('transparent');
	chart.setVersion('4');
	chart.setConfig(getBarChartConfig(name, artifact, minifiedWithScores, isDarkMode));
	return chart.getUrl();
};
