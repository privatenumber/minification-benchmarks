import fs from 'fs/promises';
import path from 'path';
import { createHash } from 'node:crypto';
import { outdent } from 'outdent';
import { commentMark } from 'comment-mark';
import { format } from 'date-fns';
import { capitalize } from 'lodash-es';
import type { BenchmarkResultSuccessWithRuns } from '@minification-benchmarks/bench/types.ts';
import { minifiersDirectory } from '@minification-benchmarks/minifiers/utils/minifiers-directory.ts';
import { getMinifiers } from '@minification-benchmarks/minifiers';
import md from 'md-pen';
import { byteSize } from '../utils/byte-size.ts';
import { percent, formatMs } from './formatting.ts';
import { getAiAnalysis } from './ai-analysis/index.ts';
import { getPublishDates } from './get-publish-dates.ts';
import {
	getAnalyzedData, type AnalyzedData, type AnalyzedArtifact,
} from './analyzed-data.ts';
import { getBarChartUrl } from './bar-chart.ts';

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
	const ratio = current.data.time / fastest.data.time;
	return md.italic(`${ratio < 10 ? ratio.toFixed(1) : Math.round(ratio)}x`);
};

const generateBenchmarkTable = (
	artifactName: string,
	artifact: AnalyzedArtifact,
) => md.table(
	[
		['Artifact', 'Original size', 'Gzip size'],
		[
			`${md.link(
				`https://www.npmjs.com/package/${artifactName}/v/${artifact.version}`,
				`${artifactName} v${artifact.version}`,
			)} (${md.link(`https://unpkg.com/${artifactName}@${artifact.version}${artifact.filePath}`, 'Source')})`,
			md.code(byteSize(artifact.size).toString()),
			md.code(byteSize(artifact.gzipSize).toString()),
			'',
		],

		['Minifier', 'Minified size', 'Minzipped size', 'Time'].map(md.bold),
		...artifact.minifiedWithScores.map(({ minifierName, minifier }, index) => {
			const { result } = minifier;

			const columns = [
				`${(index + 1).toString()}. ${md.link(
					path.relative(process.cwd(), path.join(minifiersDirectory, minifier.minifierPath)),
					minifierName,
				)}`,
			];

			if ('error' in result) {
				const message = result.error.stage || result.error.message;
				columns[0] += ` ${
					md.sub(
						`❌ ${
							message === 'timeout'
								? 'Timed out'
								: capitalize(message.split('\n')[0].slice(0, 15))
						}`,
						{
							title: message === 'timeout'
								? 'The whole benchmark process, including validation, exceeded 10 s'
								: `Failed: ${message}`,
						},
					)
				}`;

				if (message === 'timeout') {
					columns.push('-', '-', '-');
				} else {
					columns.push('❌', '❌ ', '-');
				}
			} else {
				columns.push(
					displayColumn(
						byteSize(result.data.minifiedBytes).toString(),
						percent(artifact.size, result.data.minifiedBytes),
						artifact.bestMinified.some(([name]) => name === minifierName),
					),
					displayColumn(
						byteSize(result.data.minzippedBytes).toString(),
						percent(artifact.gzipSize, result.data.minzippedBytes),
						artifact.bestMinzipped.some(([name]) => name === minifierName),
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

const generateTables = (
	analyzedData: AnalyzedData,
) => analyzedData
	.map(
		([name, artifact]) => {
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
		},
	);

const minifiers = await getMinifiers();
const publishDates = await getPublishDates(minifiers);

const readmePath = './README.md';
const readme = await fs.readFile(readmePath, 'utf8');
const analyzedData = getAnalyzedData();
const tables = generateTables(analyzedData);
const ai = await getAiAnalysis(minifiers, publishDates, analyzedData, tables, readme);

const minifiersList = md.table([
	['Minifier', 'Version', 'Release date ↓'],
	...minifiers
		// Sort by release date
		.sort(
			(a, b) => {
				const dateA = publishDates.get(a.meta.name)?.getTime() ?? 0;
				const dateB = publishDates.get(b.meta.name)?.getTime() ?? 0;
				return dateB - dateA;
			},
		)
		.map(
			({ meta }) => [
				md.link(meta.url, meta.name),
				meta.registry === 'npm'
					? md.link(`https://www.npmjs.com/package/${meta.name}/v/${meta.version}`, meta.version)
					: meta.version,
				publishDates.has(meta.name)
					? format(publishDates.get(meta.name)!, 'yyyy-MM-dd')
					: '',
			],
		),
]);

const escapeHtml = (string_ = '') => string_
	.replaceAll('&', '&amp;')
	.replaceAll('<', '&lt;')
	.replaceAll('>', '&gt;')
	.replaceAll('"', '&quot;')
	.replaceAll('\'', '&#39;');

const getLastUpdated = (content: string, fingerprint: string) => {
	const region = content.match(/<!-- lastUpdated:start -->(.*?)<!-- lastUpdated:end -->/s);
	if (!region) {
		throw new Error('README lastUpdated region not found');
	}
	const previous = region[1].match(/^(.*?)(?:<!-- data:([a-f0-9]{12}) -->)?$/s)!;
	if (!previous[2] || previous[2] === fingerprint) {
		return `${previous[1]}<!-- data:${fingerprint} -->`;
	}

	// GitHub's sanitizer keeps only `datetime` and `title` on <relative-time>, so the
	// element uses its defaults: "3 days ago" within 30 days, then a date such as "on Nov 17"
	// in the reader's time zone. The UTC fallback text reads the same way without JavaScript.
	const now = new Date();
	const fallback = new Intl.DateTimeFormat('en-US', {
		timeZone: 'UTC',
		month: 'short',
		day: 'numeric',
		year: 'numeric',
	}).format(now);
	return `<relative-time datetime="${now.toISOString()}">on ${fallback}</relative-time><!-- data:${fingerprint} -->`;
};
const dataBytes = await fs.readFile(new URL('../data/data.json', import.meta.url));
const fingerprint = createHash('sha256').update(dataBytes).digest('hex').slice(0, 12);

const newReadme = commentMark(readme, {
	lastUpdated: getLastUpdated(readme, fingerprint),
	benchmarks: ai.benchmarks,
	minifiers: minifiersList,
	aiSystemPrompt: ai.systemPrompt && escapeHtml(ai.systemPrompt),
	aiAnalysis: ai.analysis,
});

await fs.writeFile(readmePath, newReadme);
