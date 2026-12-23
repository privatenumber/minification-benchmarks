import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { commentMark } from 'comment-mark';
import { format } from 'date-fns';
import { getMinifiers } from '@minification-benchmarks/minifiers';
import md from 'md-pen';
import { getAiAnalysis } from './ai-analysis/index.ts';
import { getPublishDates } from './get-publish-dates.ts';
import { getAnalyzedData } from './analyzed-data.ts';
import { generateBenchmarks } from './benchmarks.ts';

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
	return `<relative-time datetime="${now.toISOString()}">on ${fallback}</relative-time><!-- data:${fingerprint} -->`;
};

const dataBytes = await fs.readFile(new URL('../data/data.json', import.meta.url));
const fingerprint = createHash('sha256').update(dataBytes).digest('hex').slice(0, 12);

const newReadme = commentMark(readme, {
	lastUpdated: getLastUpdated(readme, fingerprint),
	benchmarks: generateBenchmarks(analyzedData),
	minifiers: minifiersList,
	aiSystemPrompt: ai && escapeHtml(ai.systemPrompt),
	aiAnalysis: ai?.analysis,
});

await fs.writeFile(readmePath, newReadme);
