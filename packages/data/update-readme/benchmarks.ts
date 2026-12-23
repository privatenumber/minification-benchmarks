import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { outdent } from 'outdent';
import { capitalize } from 'lodash-es';
import type { BenchmarkResultSuccessWithRuns } from '@minification-benchmarks/bench/types.ts';
import { minifiersDirectory } from '@minification-benchmarks/minifiers/utils/minifiers-directory.ts';
import md from 'md-pen';
import { byteSize } from '../utils/byte-size.ts';
import {
	formatMs,
	formatOverhead,
	formatSpeedRatio,
	formatStandingsByFormat,
	getErrorSummary,
	percent,
} from './formatting.ts';
import {
	getCorpusTotals,
	isTimeout,
	type AnalyzedArtifact,
	type AnalyzedData,
} from './analyzed-data.ts';
import type { MinifierStanding } from './scoring.ts';
import { getBarChartUrl } from './bar-chart.ts';

const repositoryRoot = fileURLToPath(new URL('../../..', import.meta.url));

const getMinifierRelativePath = (minifierPath: string) => path.relative(
	repositoryRoot,
	path.join(minifiersDirectory, minifierPath),
);

const formatSizeAnnotation = (
	originalBytes: number,
	currentBytes: number,
	bestBytes: number,
	isWinner: boolean,
) => {
	const reduction = percent(originalBytes, currentBytes);
	if (isWinner || bestBytes <= 0) {
		return reduction;
	}
	const overhead = ((currentBytes - bestBytes) / bestBytes) * 100;
	return `${reduction} (${formatOverhead(overhead)})`;
};

const displayColumn = (
	text: string,
	annotation: string,
	isWinner: boolean,
) => {
	const columnText = (
		md.sup(`${isWinner ? '🏆' : ''}${annotation || ''} `)
		+ md.code(text)
	);

	return isWinner ? md.bold(columnText) : columnText;
};

const compareSpeed = (
	current: BenchmarkResultSuccessWithRuns,
	fastest?: BenchmarkResultSuccessWithRuns,
) => {
	if (!fastest || current.data.time === fastest.data.time) {
		return '';
	}
	return md.italic(formatSpeedRatio(current.data.time / fastest.data.time));
};

const formatIncompleteSummary = (incomplete: MinifierStanding[], artifactCount: number) => {
	const items = incomplete.map((standing) => {
		const reasons: string[] = [];
		if (standing.timeouts > 0) {
			reasons.push(`${standing.timeouts} timeout${standing.timeouts === 1 ? '' : 's'}`);
		}
		if (standing.errors > 0) {
			reasons.push(`${standing.errors} error${standing.errors === 1 ? '' : 's'}`);
		}
		const detail = reasons.length > 0 ? `, ${reasons.join(', ')}` : '';
		return `${standing.name} (${standing.completedRounds}/${artifactCount}${detail})`;
	});
	return md.italic(`Incomplete (excluded from overall standings): ${items.join(', ')}.`);
};

export const generateOverallTable = (analyzedData: AnalyzedData) => {
	const summary = getCorpusTotals(analyzedData);
	const bestMinifiedTotal = summary.totals.length > 0
		? Math.min(...summary.totals.map(item => item.totalMinifiedBytes))
		: undefined;
	const bestMinzippedTotal = summary.totals.length > 0
		? Math.min(...summary.totals.map(item => item.totalMinzippedBytes))
		: undefined;
	const fastestTotalTime = summary.totals.length > 0
		? Math.min(...summary.totals.map(item => item.totalTime))
		: undefined;

	const table = md.table(
		[
			['Minifier', 'Minified total', 'Minzipped total', 'Total time', 'Pareto', 'Wins', 'Avg rank'].map(md.bold),
			...summary.totals.map((item, index) => {
				const isMinifiedWinner = item.totalMinifiedBytes === bestMinifiedTotal;
				const isMinzippedWinner = item.totalMinzippedBytes === bestMinzippedTotal;
				const isFastest = item.totalTime === fastestTotalTime;

				return [
					`${(index + 1).toString()}. ${md.link(getMinifierRelativePath(item.minifierPath), item.minifierName)}`,
					displayColumn(
						byteSize(item.totalMinifiedBytes),
						formatSizeAnnotation(
							summary.totalOriginalBytes,
							item.totalMinifiedBytes,
							bestMinifiedTotal ?? 0,
							isMinifiedWinner,
						),
						isMinifiedWinner,
					),
					displayColumn(
						byteSize(item.totalMinzippedBytes),
						formatSizeAnnotation(
							summary.totalOriginalGzipBytes,
							item.totalMinzippedBytes,
							bestMinzippedTotal ?? 0,
							isMinzippedWinner,
						),
						isMinzippedWinner,
					),
					displayColumn(
						formatMs(item.totalTime),
						isFastest ? '' : md.italic(formatSpeedRatio(item.speedRatio)),
						isFastest,
					),
					item.pareto
						? md.sup('★', { title: 'Pareto-optimal on corpus totals (not dominated in both minzipped size and time)' })
						: '',
					md.code(`${item.roundWins}/${summary.artifactCount}`),
					md.code(item.averageRank.toFixed(2)),
				];
			}),
		],
		{
			align: ['left', 'right', 'right', 'right', 'center', 'right', 'right'],
		},
	);

	const intro = `Summed across all ${summary.artifactCount} artifacts (Original: ${md.code(byteSize(summary.totalOriginalBytes))} raw, ${md.code(byteSize(summary.totalOriginalGzipBytes))} gzip). Only minifiers that completed every artifact without errors or timeouts are eligible for overall ranking and corpus totals.`;

	const sections = [
		md.h3(`Overall (all ${summary.artifactCount} artifacts)`),
		intro,
		md.el('div', { align: 'center' }, `\n\n${table}\n`),
	];

	if (summary.incomplete.length > 0) {
		sections.push(formatIncompleteSummary(summary.incomplete, summary.artifactCount));
	}

	const byFormat = formatStandingsByFormat(summary);
	if (byFormat) {
		sections.push(md.h4('Standings by format'), byFormat);
	}

	return sections.join('\n\n');
};

const getArtifactLinks = (artifactName: string, artifact: AnalyzedArtifact) => {
	const packageName = artifact.package ?? artifactName;
	const registry = md.link(
		`https://www.npmjs.com/package/${packageName}/v/${artifact.version}`,
		`${artifactName} v${artifact.version}`,
	);
	const source = md.link(`https://unpkg.com/${packageName}@${artifact.version}${artifact.filePath}`, 'Source');
	return `${registry} (${source})${artifact.format === 'esm' ? ' ESM' : ''}`;
};

export const generateBenchmarkTable = (
	artifactName: string,
	artifact: AnalyzedArtifact,
) => md.table(
	[
		['Artifact', 'Original size', 'Gzip size'],
		[
			getArtifactLinks(artifactName, artifact),
			md.code(byteSize(artifact.size)),
			md.code(byteSize(artifact.gzipSize)),
			'',
		],

		['Minifier', 'Minified size', 'Minzipped size', 'Time'].map(md.bold),
		...artifact.minifiedWithScores.map((entry) => {
			const { minifierName, minifier, pareto } = entry;
			const { result } = minifier;

			const paretoBadge = pareto
				? ` ${md.sup('★', { title: 'Pareto-optimal (not dominated in both minzipped size and time)' })}`
				: '';

			const columns = [
				`${entry.rank}. ${md.link(
					getMinifierRelativePath(minifier.minifierPath),
					minifierName,
				)}${paretoBadge}`,
			];

			if ('error' in result) {
				const timedOut = isTimeout(result);
				const summary = getErrorSummary(result.error);
				columns[0] += ` ${
					md.sub(
						`❌ ${timedOut ? 'Timed out' : capitalize(summary)}`,
						{
							title: timedOut
								? 'Minification exceeded 10 s'
								: `Failed: ${summary}`,
						},
					)
				}`;

				if (timedOut) {
					columns.push('-', '-', '-');
				} else {
					columns.push('❌', '❌ ', '-');
				}
			} else {
				const isMinifiedWinner = artifact.bestMinified.some(([name]) => name === minifierName);
				const bestMinifiedBytes = artifact.bestMinified[0]?.[1].result.data.minifiedBytes ?? 0;
				const isMinzippedWinner = artifact.bestMinzipped.some(([name]) => name === minifierName);
				const bestMinzippedBytes = artifact.bestMinzipped[0]?.[1].result.data.minzippedBytes ?? 0;

				columns.push(
					displayColumn(
						byteSize(result.data.minifiedBytes),
						formatSizeAnnotation(
							artifact.size,
							result.data.minifiedBytes,
							bestMinifiedBytes,
							isMinifiedWinner,
						),
						isMinifiedWinner,
					),
					displayColumn(
						byteSize(result.data.minzippedBytes),
						formatSizeAnnotation(
							artifact.gzipSize,
							result.data.minzippedBytes,
							bestMinzippedBytes,
							isMinzippedWinner,
						),
						isMinzippedWinner,
					),
					displayColumn(
						formatMs(result.data.time),
						compareSpeed(result, artifact.bestSpeed[0]?.[1].result),
						artifact.bestSpeed.some(([name]) => name === minifierName),
					),
				);
			}

			return columns;
		}),
	],
	{
		align: ['left', 'right', 'right', 'right'],
	},
);

export const generateBenchmarks = (
	analyzedData: AnalyzedData,
) => [
	generateOverallTable(analyzedData),
	...analyzedData.map(([name, artifact]) => {
		const lightUrl = getBarChartUrl(name, artifact, artifact.minifiedWithScores);
		const darkUrl = getBarChartUrl(name, artifact, artifact.minifiedWithScores, true);

		/**
		 * GitHub hides elements whose href ends in #gh-*-mode-only based on the
		 * GitHub theme. A <picture> media query follows the OS theme instead, and
		 * the fragment on an <img> src is lost when GitHub proxies it through camo
		 */
		return [
			outdent`
			<a href="${lightUrl}#gh-light-mode-only"><img src="${lightUrl}"></a>
			<a href="${darkUrl}#gh-dark-mode-only"><img src="${darkUrl}"></a>
			`,
			md.el('div', { align: 'center' }, `\n\n${generateBenchmarkTable(name, artifact)}\n`),
		].join('\n\n');
	}),
].join('\n\n----\n\n');
