import QuickChart from 'quickchart-js';
import type { Context } from 'chartjs-plugin-datalabels';
import { byteSize } from '../utils/byte-size.ts';
import { type AnalyzedArtifact, isSuccessful, isTimeout } from './analyzed-data.ts';
import {
	formatMs, formatOverhead, formatSpeedRatio, roundTo,
} from './formatting.ts';

type RowLabelContext = Pick<Context, 'dataIndex'> & {
	dataset: {
		rowLabels: string[];
		isError: boolean[];
		okColor: string;
		errorColor: string;
	};
};

const rowLabelFormatter = (_value: number, context: RowLabelContext) => (
	context.dataset.rowLabels[context.dataIndex]
);
const rowLabelColor = (context: RowLabelContext) => (
	context.dataset.isError[context.dataIndex] ? context.dataset.errorColor : context.dataset.okColor
);

const light = {
	text: '#333',
	grid: '#33333340',
	error: '#b91c1c',
	size: '#3b82f6',
	speed: '#f59e0b',
};
const dark = {
	text: '#f0f6fc',
	grid: '#f0f6fc1a',
	error: '#fca5a5',
	size: '#60a5fa',
	speed: '#fbbf24',
};

export const getBarChartConfig = (name: string, artifact: AnalyzedArtifact, isDarkMode = false) => {
	const { minifiedWithScores } = artifact;
	const colors = isDarkMode ? dark : light;
	const { text } = colors;
	const best = artifact.bestMinzipped[0]?.[1].result.data;
	const fastest = artifact.bestSpeed[0]?.[1].result.data.time;
	const original = `Original: ${byteSize(artifact.gzipSize).toString()} gzip`;
	const subtitle = best && fastest !== undefined
		? `Best minzipped: ${byteSize(best.minzippedBytes).toString()} · Fastest: ${formatMs(fastest)} · ${original}`
		: `No successful runs · ${original}`;

	return {
		type: 'bar',
		data: {
			labels: minifiedWithScores.map(entry => entry.minifierName),
			datasets: [
				{
					label: 'Size overhead (+%)',
					data: minifiedWithScores.map(entry => roundTo(entry.pctSizeOverhead, 2)),
					backgroundColor: colors.size,
					datalabels: { display: false },
				},
				{
					label: 'Speed penalty',
					data: minifiedWithScores.map(entry => roundTo(entry.speedPenalty, 2)),
					backgroundColor: colors.speed,
					rowLabels: minifiedWithScores.map((entry) => {
						const { result } = entry.minifier;
						if ('error' in result) {
							return isTimeout(result) ? 'Timed out (>10s)' : `Failed (${result.error.stage || 'unknown stage'})`;
						}
						return `${formatOverhead(entry.pctSizeOverhead)} · ${formatSpeedRatio(entry.speedRatio)}`;
					}),
					isError: minifiedWithScores.map(entry => !isSuccessful(entry)),
					okColor: text,
					errorColor: colors.error,
				},
			] as const,
		},
		options: {
			indexAxis: 'y',
			layout: { padding: { right: 135 } },
			scales: {
				x: {
					stacked: true,
					min: 0,
					ticks: { color: text },
					grid: { color: colors.grid },
					title: {
						display: true,
						text: 'Score (lower is better)',
						color: text,
					},
				},
				y: {
					stacked: true,
					ticks: {
						color: text,
						autoSkip: false,
					},
					grid: { display: false },
				},
			},
			plugins: {
				title: {
					display: true,
					text: `${name} v${artifact.version}`,
					font: { size: 20 },
					color: text,
				},
				subtitle: {
					display: true,
					text: subtitle,
					color: text,
				},
				legend: { labels: { color: text } },
				datalabels: {
					anchor: 'end',
					align: 'right',
					formatter: rowLabelFormatter,
					color: rowLabelColor,
				},
			},
		},
	};
};

export const getBarChartUrl = (name: string, artifact: AnalyzedArtifact, isDarkMode = false) => {
	const chart = new QuickChart();
	chart.setFormat('svg');
	chart.setWidth(720);
	chart.setHeight(Math.max(260, 145 + artifact.minifiedWithScores.length * 22));
	chart.setBackgroundColor('transparent');
	chart.setVersion('4');
	chart.setConfig(getBarChartConfig(name, artifact, isDarkMode));
	return chart.getUrl();
};
