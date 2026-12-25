import md from 'md-pen';
import type { MinifierLoaded } from '@minification-benchmarks/minifiers';
import { format } from 'date-fns';
import { byteSize } from '../../utils/byte-size.ts';
import {
	formatMs, formatOverhead, formatSpeedRatio,
} from '../formatting.ts';
import {
	getChampion, isEliminated, isTimeout, SPEED_WEIGHT, type AnalyzedData,
} from '../analyzed-data.ts';

const incompleteRow = (name: string, status: string) => ['-', name, '-', '-', '-', '-', '-', status];

export const getMessage = (
	minifiers: MinifierLoaded[],
	publishDates: Map<string, Date>,
	data: AnalyzedData,
) => {
	const { champion, standings } = getChampion(data);
	const runnerUp = standings[1];
	const timedOut = new Set<string>();
	const eliminated = new Map<string, string[]>();
	const names = new Set(data.flatMap(([, artifact]) => Object.keys(artifact.minified)));
	const sortedData = data.toSorted(([, a], [, b]) => a.gzipSize - b.gzipSize);
	const rounds = sortedData.map(([artifactName, artifact], index) => {
		const rows = artifact.minifiedWithScores.map((entry) => {
			const { minifierName, minifier: { result } } = entry;
			if ('error' in result) {
				const { stage, message } = result.error;
				if (isEliminated(result)) {
					const failures = eliminated.get(minifierName) ?? [];
					failures.push(`"${artifactName}"${stage ? ` (${stage})` : ''}: ${JSON.stringify(message)}`);
					eliminated.set(minifierName, failures);
				}
				const timeout = isTimeout(result);
				if (timeout) {
					timedOut.add(minifierName);
				}
				const status = timeout ? 'Timed out (>10s)' : `Failed${stage ? ` (${stage})` : ''}`;
				return incompleteRow(minifierName, status);
			}
			const { minzippedBytes, time } = result.data;
			return [
				String(entry.rank),
				minifierName,
				byteSize(minzippedBytes).toString(),
				formatOverhead(entry.pctSizeOverhead),
				formatMs(time),
				formatSpeedRatio(entry.speedRatio),
				entry.score.toFixed(3),
				'Completed',
			];
		});
		for (const name of names) {
			if (!Object.hasOwn(artifact.minified, name)) {
				rows.push(incompleteRow(name, 'No result'));
			}
		}
		return [
			md.h2(`Round ${index + 1}: npm package "${artifactName}" (${byteSize(artifact.gzipSize).toString()} gzipped)`),
			md.table([['Rank', 'Minifier', 'Minzipped', 'Overhead', 'Time', 'Speed', 'Score', 'Status'], ...rows]),
		].join('\n\n');
	});

	return [
		md.h1('Minifiers'),
		md.ul(minifiers.map(({ name, meta }) => {
			const publishDate = publishDates.get(meta.name);
			return `${name} v${meta.version}${publishDate ? ` released ${format(publishDate, 'yyyy-MM-dd')}` : ''}`;
		})),
		md.h1('Scoring method'),
		`Lower is better: score = pctSizeOverhead + ${SPEED_WEIGHT} * log2(time / fastestTime), with minzipped overhead relative to the smallest run.`,
		'Scores are rounded for display; use the rank column for finishing order.',
		'Only tools that complete every round qualify for champion. Most round wins takes it, with ties broken by lowest average rank, then name.',
		md.h1('Champion'),
		champion ? `The benchmark's champion is ${champion.name}, with ${champion.wins} round wins out of ${data.length}.` : 'The benchmark has no champion.',
		runnerUp && `Runner-up: ${runnerUp.name}, with ${runnerUp.wins} round wins.`,
		timedOut.size > 0 && `Ineligible due to at least one timeout: ${[...timedOut].join(', ')}.`,
		md.h1('Race results'),
		...rounds,
		md.h1('Eliminated'),
		...(eliminated.size > 0
			? [...eliminated].flatMap(([name, failures]) => [md.h2(name), md.ul(failures)])
			: ['No non-timeout failures.']),
	].filter(Boolean).join('\n\n');
};
