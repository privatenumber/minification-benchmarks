import { outdent } from 'outdent';
import type { MinifierLoaded } from '@minification-benchmarks/minifiers';
import { format } from 'date-fns';
import { byteSize } from '../../utils/byte-size.ts';
import {
	formatMs,
	formatOverhead,
	formatSpeedRatio,
	formatStandingsByFormat,
} from '../formatting.ts';
import { SPEED_WEIGHT } from '../scoring.ts';
import {
	getCorpusTotals,
	isHardError,
	isSuccessful,
	isTimeout,
	type AnalyzedArtifact,
	type AnalyzedData,
	type MinifierWithScore,
} from '../analyzed-data.ts';

type FailureDetail = {
	artifactName: string;
	stage?: string;
	message: string;
};

type ReliabilitySummary = {
	completedRounds: number;
	timeouts: string[];
	errors: FailureDetail[];
};

const collectReliability = (data: AnalyzedData) => {
	const byMinifier = new Map<string, ReliabilitySummary>();

	for (const [artifactName, artifact] of data) {
		for (const [minifierName, minified] of Object.entries(artifact.minified)) {
			let record = byMinifier.get(minifierName);
			if (!record) {
				record = {
					completedRounds: 0,
					timeouts: [],
					errors: [],
				};
				byMinifier.set(minifierName, record);
			}

			if ('data' in minified.result) {
				record.completedRounds += 1;
			} else if (isTimeout(minified.result)) {
				record.timeouts.push(artifactName);
			} else if (isHardError(minified.result)) {
				record.errors.push({
					artifactName,
					stage: minified.result.error.stage,
					message: minified.result.error.message,
				});
			}
		}
	}

	return byMinifier;
};

const formatRoundRow = (entry: MinifierWithScore) => {
	if (isSuccessful(entry)) {
		const { minifiedBytes, minzippedBytes, time } = entry.minifier.result.data;
		return `| ${entry.rank} | ${entry.minifierName} | ${byteSize(minifiedBytes)} | ${byteSize(minzippedBytes)} | ${formatOverhead(entry.pctAboveSmallest)} | ${formatMs(time)} | ${formatSpeedRatio(entry.speedRatio)} | ${entry.score.toFixed(2)} | ${entry.pareto ? 'yes' : 'no'} | ok |`;
	}

	const { result } = entry.minifier;
	if (!('error' in result)) {
		return '';
	}
	const status = isTimeout(result)
		? 'timeout (>10s)'
		: `error${result.error.stage ? ` (${result.error.stage})` : ''}`;
	return `| ${entry.rank} | ${entry.minifierName} | - | - | - | - | - | - | no | ${status} |`;
};

const formatRoundSection = (
	artifactName: string,
	artifact: AnalyzedArtifact,
	round: number,
) => {
	const header = '| Rank | Minifier | Raw minified | Minzipped | Overhead vs smallest | Time | Speed ratio | Score | Pareto | Status |';
	const separator = '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |';
	const rows = artifact.minifiedWithScores.map(formatRoundRow).join('\n');
	const source = artifact.package
		? `artifact "${artifactName}" from npm package "${artifact.package}"`
		: `npm package "${artifactName}"`;

	return outdent`
	## Round ${round}: ${source} (${byteSize(artifact.size)} raw, ${byteSize(artifact.gzipSize)} gzipped${artifact.format === 'esm' ? ', ESM' : ''})
	Pareto frontier: ${artifact.paretoMinifiers.join(', ') || 'none'}

	${header}
	${separator}
	${rows}
	`;
};

const formatCorpusSection = (summary: ReturnType<typeof getCorpusTotals>) => {
	const paretoNames = summary.totals
		.filter(item => item.pareto)
		.map(item => item.minifierName);

	const header = '| Rank | Minifier | Raw minified total | Minzipped total | Overhead vs smallest | Total time | Speed ratio | Pareto | Round wins | Avg rank |';
	const separator = '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |';
	const rows = summary.totals.map((item, index) => (
		`| ${index + 1} | ${item.minifierName} | ${byteSize(item.totalMinifiedBytes)} | ${byteSize(item.totalMinzippedBytes)} | ${formatOverhead(item.pctSizeOverhead)} | ${formatMs(item.totalTime)} | ${formatSpeedRatio(item.speedRatio)} | ${item.pareto ? 'yes' : 'no'} | ${item.roundWins}/${summary.artifactCount} | ${item.averageRank.toFixed(2)} |`
	)).join('\n');

	return outdent`
	Original corpus total: ${byteSize(summary.totalOriginalBytes)} raw, ${byteSize(summary.totalOriginalGzipBytes)} gzipped.
	Corpus Pareto frontier: ${paretoNames.join(', ') || 'none'}.

	${summary.totals.length > 0 ? `${header}\n${separator}\n${rows}` : 'No minifier completed every artifact.'}
	`;
};

const formatReliabilityLine = (
	name: string,
	eligible: boolean,
	totalRounds: number,
	record: ReliabilitySummary,
) => {
	const timeoutNote = record.timeouts.length > 0
		? `${record.timeouts.length} timeout${record.timeouts.length === 1 ? '' : 's'} (${record.timeouts.join(', ')})`
		: '0 timeouts';
	const errorNote = record.errors.length > 0
		? `${record.errors.length} error${record.errors.length === 1 ? '' : 's'} (${record.errors.map(error => `${error.artifactName}${error.stage ? ` [${error.stage}]` : ''}`).join(', ')})`
		: '0 errors';
	const status = eligible ? 'eligible' : 'disqualified from overall champion';
	return `- ${name}: ${record.completedRounds}/${totalRounds} completed, ${timeoutNote}, ${errorNote} (${status})`;
};

const formatEliminatedSection = (
	data: AnalyzedData,
	reliability: Map<string, ReliabilitySummary>,
) => {
	const totalRounds = data.length;
	const eliminatedEntries = [...reliability.entries()]
		.filter(([, record]) => record.errors.length > 0)
		.toSorted(([a], [b]) => (a < b ? -1 : (a > b ? 1 : 0)));

	if (eliminatedEntries.length === 0) {
		return 'None.';
	}

	return eliminatedEntries.map(([minifierName, record]) => {
		const timeoutSummary = record.timeouts.length > 0
			? `; ${record.timeouts.length} timeout${record.timeouts.length === 1 ? '' : 's'} (${record.timeouts.join(', ')})`
			: '';
		const errorLines = record.errors.map(error => (
			`- Failed "${error.artifactName}"${error.stage ? ` in ${error.stage} stage` : ''}: ${JSON.stringify(error.message)}`
		)).join('\n');

		return outdent`
		## ${minifierName}
		Completed ${record.completedRounds}/${totalRounds} rounds${timeoutSummary}; ${record.errors.length} error${record.errors.length === 1 ? '' : 's'}:
		${errorLines}
		`;
	}).join('\n\n');
};

export const getMessage = (
	minifiers: MinifierLoaded[],
	publishDates: Map<string, Date>,
	data: AnalyzedData,
) => {
	const summary = getCorpusTotals(data);
	const { champion, standings, allStandings } = summary;
	const byFormat = formatStandingsByFormat(summary);
	const runnerUp = standings[1];
	const reliability = collectReliability(data);
	const rounds = data.toSorted(
		([, artifactA], [, artifactB]) => artifactA.gzipSize - artifactB.gzipSize,
	);

	const reliabilityLines = allStandings.map((standing) => {
		const record = reliability.get(standing.name) ?? {
			completedRounds: standing.completedRounds,
			timeouts: [],
			errors: [],
		};
		return formatReliabilityLine(standing.name, standing.eligible, data.length, record);
	}).join('\n');

	return outdent`
	# Minifiers
	${
		minifiers
			.map((minifier) => {
				const publishDate = publishDates.get(minifier.meta.name);
				return `- ${minifier.name} v${minifier.meta.version}${publishDate ? ` released ${format(publishDate, 'yyyy-MM-dd')}` : ''}`;
			})
			.join('\n')
	}

	# Scoring method
	Each round ranks successful minifiers by a scale-free balanced score (lower is better):
	score = pctSizeOverhead + ${SPEED_WEIGHT} * log2(time / fastestTime)
	where pctSizeOverhead is the percentage above the round's smallest minzipped size, and ${SPEED_WEIGHT} * log2(10) ≈ 1.0 (10x speed ≈ 1% minzipped size).
	A minifier is Pareto-optimal when no other tool is both smaller-or-equal in minzipped size and faster-or-equal in time (with at least one strictly better).
	Only minifiers that complete every artifact without errors or timeouts are eligible for the overall champion and corpus totals.

	# Champion
	${champion ? `The benchmark's champion is ${champion.name}, with ${champion.wins} round wins out of ${data.length} (average rank ${champion.averageRank.toFixed(2)}).` : 'The benchmark has no champion.'}
	${runnerUp ? `Runner-up: ${runnerUp.name}, with ${runnerUp.wins} round wins (average rank ${runnerUp.averageRank.toFixed(2)}).` : ''}

	# Corpus totals (all ${data.length} artifacts completed)
	${formatCorpusSection(summary)}${byFormat ? `\n\n## Standings by format\n${byFormat}` : ''}

	# Completion & reliability
	${reliabilityLines}

	# Race results
	${rounds.map(([artifactName, artifact], index) => formatRoundSection(artifactName, artifact, index + 1)).join('\n\n')}

	# Eliminated
	${formatEliminatedSection(data, reliability)}
	`;
};
