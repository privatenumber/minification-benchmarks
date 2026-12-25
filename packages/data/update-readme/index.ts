import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { commentMark } from 'comment-mark';
import { format } from 'date-fns';
import { minifiersDirectory } from '@minification-benchmarks/minifiers/utils/minifiers-directory.ts';
import { getMinifiers } from '@minification-benchmarks/minifiers';
import md from 'md-pen';
import { byteSize } from '../utils/byte-size.ts';
import {
	percent, formatMs, formatOverhead, formatSpeedRatio,
} from './formatting.ts';
import { getAiAnalysis } from './ai-analysis/index.ts';
import { getPublishDates } from './get-publish-dates.ts';
import {
	getAnalyzedData, isTimeout, type AnalyzedData, type AnalyzedArtifact,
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

const capitalize = (text: string) => text[0].toUpperCase() + text.slice(1);

const displaySize = (size: number, original: number, smallest: number) => {
	const overhead = smallest > 0 && size > smallest
		? ` (${formatOverhead(((size - smallest) / smallest) * 100)})`
		: '';
	const annotation = percent(original, size) + overhead;
	return displayColumn(byteSize(size).toString(), annotation, size === smallest);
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
		...artifact.minifiedWithScores.map(({
			minifierName, minifier, rank, speedRatio,
		}) => {
			const { result } = minifier;
			const label = `${rank}. ${md.link(
				path.relative(process.cwd(), path.join(minifiersDirectory, minifier.minifierPath)),
				minifierName,
			)}`;

			if ('error' in result) {
				const timeout = isTimeout(result);
				const message = result.error.stage || result.error.message || 'failed';
				const status = md.sub(`❌ ${timeout ? 'Timed out' : capitalize(message.split('\n')[0].slice(0, 15) || 'failed')}`, {
					title: timeout ? 'Minification exceeded 10 s' : `Failed: ${message}`,
				});
				const placeholder = timeout ? '-' : '❌';
				return [`${label} ${status}`, placeholder, placeholder, '-'];
			}

			const { minifiedBytes, minzippedBytes, time } = result.data;
			const fastest = time === artifact.bestSpeed[0][1].result.data.time;
			const bestMinified = artifact.bestMinified[0][1].result.data.minifiedBytes;
			const bestMinzipped = artifact.bestMinzipped[0][1].result.data.minzippedBytes;
			return [
				label,
				displaySize(minifiedBytes, artifact.size, bestMinified),
				displaySize(minzippedBytes, artifact.gzipSize, bestMinzipped),
				displayColumn(formatMs(time), fastest ? '' : md.italic(formatSpeedRatio(speedRatio)), fastest),
			];
		}),
	],
	{
		align: ['left', 'right', 'right', 'right'],
	},
);

const generateBenchmarks = (analyzedData: AnalyzedData) => analyzedData.map(([name, artifact]) => {
	// GitHub's theme selector matches the link's href, not the proxied image's src.
	const light = getBarChartUrl(name, artifact);
	const dark = getBarChartUrl(name, artifact, true);
	const charts = [
		md.el('a', { href: `${light}#gh-light-mode-only` }, md.el('img', { src: light })),
		md.el('a', { href: `${dark}#gh-dark-mode-only` }, md.el('img', { src: dark })),
	].join('\n');
	const table = md.el('div', { align: 'center' }, `\n\n${generateBenchmarkTable(name, artifact)}\n`);
	return `${charts}\n\n${table}`;
}).join(`\n\n${md.hr()}\n\n`);

const minifiers = await getMinifiers();
const publishDates = await getPublishDates(minifiers);

const analyzedData = getAnalyzedData();
const ai = await getAiAnalysis(
	minifiers,
	publishDates,
	analyzedData,
);

const readmePath = './README.md';
const readme = await fs.readFile(readmePath, 'utf8');

const minifiersList = md.table([
	['Minifier', 'Version', 'Release date ↓'],
	...minifiers
		// Sort by release date
		.toSorted(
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
	const date = md.el('relative-time', { datetime: now.toISOString() }, `on ${fallback}`);
	return `${date}<!-- data:${fingerprint} -->`;
};
const dataBytes = await fs.readFile(path.join(import.meta.dirname, '../data/data.json'));
const fingerprint = crypto.hash('sha256', dataBytes).slice(0, 12);

const newReadme = commentMark(readme, {
	lastUpdated: getLastUpdated(readme, fingerprint),
	benchmarks: generateBenchmarks(analyzedData),
	minifiers: minifiersList,
	aiSystemPrompt: ai && escapeHtml(ai.systemPrompt),
	aiAnalysis: ai?.analysis,
});

await fs.writeFile(readmePath, newReadme);
