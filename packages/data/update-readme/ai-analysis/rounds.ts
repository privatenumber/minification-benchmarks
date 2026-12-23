import md from 'md-pen';
import { isSuccessful, type AnalyzedData, type AnalyzedArtifact } from '../analyzed-data.ts';

const getMargins = (artifact: AnalyzedArtifact) => {
	const [first, second] = artifact.minifiedWithScores;
	if (!second || !isSuccessful(first) || !isSuccessful(second)) {
		return {};
	}

	const a = first.minifier.result.data;
	const b = second.minifier.result.data;
	const difference = (delta: number, unit: string) => {
		const gap = Math.abs(delta);
		const amount = gap > 0 && gap < 0.01
			? 'under 0.01'
			: gap.toLocaleString('en-US', { maximumFractionDigits: 2 });
		return {
			value: `${amount} ${gap === 1 && unit === 'bytes' ? 'byte' : unit}`,
			leader: delta === 0 ? 'tie' : (delta < 0 ? first.minifierName : second.minifierName),
		};
	};
	return {
		rawGap: difference(a.minifiedBytes - b.minifiedBytes, 'bytes'),
		gzipGap: difference(a.minzippedBytes - b.minzippedBytes, 'bytes'),
		timeGap: difference(a.time - b.time, 'ms'),
	};
};

export const getRounds = (data: AnalyzedData) => {
	const wins = new Map<string, number>();
	let streaks = new Map<string, number>();
	return data.map(([name, artifact]) => {
		const best = artifact.minifiedWithScores[0];
		const winners = artifact.minifiedWithScores
			.filter(isSuccessful)
			.filter(entry => entry.score === best.score);
		streaks = new Map(winners.map(({ minifierName }) => {
			wins.set(minifierName, (wins.get(minifierName) ?? 0) + 1);
			return [minifierName, (streaks.get(minifierName) ?? 0) + 1];
		}));

		const score = Array.from(wins, ([tool, count]) => `${tool} ${count}`).join(', ') || 'no wins';
		const slots: Record<string, string> = { score };
		const comparisons = Object.entries(getMargins(artifact)).map(([key, { value, leader }]) => {
			slots[key] = value;
			return `{${key}}=${value} (${leader})`;
		});
		const pair = artifact.minifiedWithScores.slice(0, 2).map(entry => entry.minifierName);
		const facts = [
			`Table wins so far, before eliminations: {score}=${score}`,
			...Array.from(streaks, ([tool, count]) => `${tool}: ${count} in a row`),
		];
		if (winners.length === 0) {
			facts.push('No tool completed this round.');
		}
		if (comparisons.length > 0) {
			facts.push(`${pair.join(' vs ')} gaps (smaller/faster tool): ${comparisons.join(', ')}`);
		}
		for (const { minifierName, minifier } of artifact.minifiedWithScores) {
			if ('error' in minifier.result) {
				facts.push(`${minifierName}: ${minifier.result.error.message === 'timeout' ? 'timeout' : 'failed'}`);
			}
		}
		return {
			name,
			artifact,
			winners,
			facts: facts.join('\n'),
			slots,
		};
	});
};

export type Rounds = ReturnType<typeof getRounds>;

export const formatCall = (call: string, slots: Record<string, string>) => {
	if (/[\r\n]|\b\d/.test(call)) {
		throw new Error('Round commentary must be one line and use slots for numbers');
	}
	const text = call.replaceAll(/\{(\w+)\}/g, (match, key: string) => (Object.hasOwn(slots, key) ? slots[key] : match));
	if (/[{}]/.test(text) || text.split(/\s+/).length > 35) {
		throw new Error('Unknown slot or more than 35 words in round commentary');
	}
	return text;
};

export const renderBenchmarks = (
	tables: string[],
	rounds: Rounds,
	calls: Map<string, string>,
) => rounds.map(({ name }, index) => {
	const label = md.bold(`Round ${index + 1} · ${md.escape(name)}`);
	const quote = md.blockquote(`${label}<br>\n${md.escape(calls.get(name)!)}`);
	return `${tables[index]}\n\n${quote}`;
}).join('\n\n----\n\n');
