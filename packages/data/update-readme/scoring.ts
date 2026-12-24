// 0.3 * log2(10) ≈ 1, so 10x faster offsets about 1% more bytes.
export const SPEED_WEIGHT = 0.3;
export const SCORE_EPSILON = 1e-9;

export type Measurement = {
	minifierName: string;
	bytes: number;
	time: number;
};

type Failure = {
	minifierName: string;
	failure: 'timeout' | 'error';
};

export type RoundResult = Measurement | Failure;

export const scoreRound = (
	bytes: number,
	time: number,
	smallestBytes: number,
	fastestTime: number,
	speedWeight = SPEED_WEIGHT,
) => {
	const pctAboveSmallest = smallestBytes > 0 ? ((bytes - smallestBytes) / smallestBytes) * 100 : 0;
	const speedRatio = fastestTime > 0 && time > 0 ? time / fastestTime : 1;
	const speedPenalty = speedWeight * Math.log2(Math.max(1, speedRatio));
	return {
		pctAboveSmallest,
		speedRatio,
		speedPenalty,
		score: pctAboveSmallest + speedPenalty,
	};
};

export const computePareto = (points: readonly Measurement[]) => {
	const sorted = points.toSorted((a, b) => a.bytes - b.bytes || a.time - b.time);
	const frontier = new Set<string>();
	let best: Measurement | undefined;
	for (const point of sorted) {
		// After sorting by size, only a faster point or an exact tie can join the frontier.
		if (
			!best
			|| point.time < best.time
			|| (point.bytes === best.bytes && point.time === best.time)
		) {
			frontier.add(point.minifierName);
			best = point;
		}
	}
	return frontier;
};

const scoreMeasurements = <Point extends Measurement>(points: Point[], speedWeight: number) => {
	const smallestBytes = Math.min(...points.map(point => point.bytes));
	const fastestTime = Math.min(...points.map(point => point.time));
	const frontier = computePareto(points);
	return points.map(point => ({
		...point,
		...scoreRound(point.bytes, point.time, smallestBytes, fastestTime, speedWeight),
		pareto: frontier.has(point.minifierName),
	}));
};

export type RankedSuccess = Measurement & ReturnType<typeof scoreRound> & {
	rank: number;
	pareto: boolean;
};

export type RankedMinifier = RankedSuccess | (Failure & {
	rank: number;
	score: number;
	pareto: false;
});

const compareNames = (a: string, b: string) => (a < b ? -1 : (a > b ? 1 : 0));

export const rankArtifactMinifiers = (
	results: readonly RoundResult[],
	speedWeight = SPEED_WEIGHT,
): RankedMinifier[] => {
	const measurements: Measurement[] = [];
	const failures: Failure[] = [];
	for (const result of results) {
		if ('failure' in result) {
			failures.push(result);
		} else {
			measurements.push(result);
		}
	}

	const sorted = scoreMeasurements(measurements, speedWeight).sort((a, b) => (
		a.score - b.score || compareNames(a.minifierName, b.minifierName)
	));
	let rank = 1;
	const ranked: RankedMinifier[] = sorted.map((entry, index) => {
		// Compare with the first score in this rank so near-ties cannot chain across the threshold.
		if (entry.score - sorted[rank - 1].score > SCORE_EPSILON) {
			rank = index + 1;
		}
		return {
			...entry,
			rank,
		};
	});

	failures.sort((a, b) => compareNames(a.minifierName, b.minifierName));
	for (const entry of failures) {
		ranked.push({
			...entry,
			rank: results.length,
			score: Number.POSITIVE_INFINITY,
			pareto: false,
		});
	}
	return ranked;
};

type RoundTotals = {
	name: string;
	wins: number;
	rankSum: number;
	rounds: number;
	completedRounds: number;
	timeouts: number;
	errors: number;
	totalBytes: number;
	totalTime: number;
};

export type MinifierStanding = RoundTotals & {
	averageRank: number;
	eligible: boolean;
};

const recordRoundEntry = (standing: RoundTotals, entry: RankedMinifier) => {
	standing.rankSum += entry.rank;
	standing.rounds += 1;
	if ('failure' in entry) {
		if (entry.failure === 'timeout') {
			standing.timeouts += 1;
		} else {
			standing.errors += 1;
		}
		return;
	}

	standing.completedRounds += 1;
	standing.totalBytes += entry.bytes;
	standing.totalTime += entry.time;
	if (entry.rank === 1) {
		standing.wins += 1;
	}
};

type RankedRounds = readonly (readonly RankedMinifier[])[];

export const computeStandings = (rounds: RankedRounds) => {
	const totals = new Map<string, RoundTotals>();
	for (const round of rounds) {
		for (const entry of round) {
			let standing = totals.get(entry.minifierName);
			if (!standing) {
				standing = {
					name: entry.minifierName,
					wins: 0,
					rankSum: 0,
					rounds: 0,
					completedRounds: 0,
					timeouts: 0,
					errors: 0,
					totalBytes: 0,
					totalTime: 0,
				};
				totals.set(entry.minifierName, standing);
			}
			recordRoundEntry(standing, entry);
		}
	}

	const standings: MinifierStanding[] = [];
	const incomplete: MinifierStanding[] = [];
	for (const record of totals.values()) {
		const eligible = record.completedRounds === rounds.length;
		const group = eligible ? standings : incomplete;
		group.push({
			...record,
			eligible,
			averageRank: record.rankSum / record.rounds,
		});
	}
	standings.sort((a, b) => (
		b.wins - a.wins
		|| a.averageRank - b.averageRank
		|| compareNames(a.name, b.name)
	));
	incomplete.sort((a, b) => (
		b.completedRounds - a.completedRounds
		|| a.errors - b.errors
		|| a.averageRank - b.averageRank
		|| compareNames(a.name, b.name)
	));

	return {
		champion: standings.at(0),
		standings,
		incomplete,
		allStandings: [...standings, ...incomplete],
	};
};

/** Totals retain standings order: round wins descending, average rank ascending, then name. */
export const computeCorpusTotals = (rounds: RankedRounds, speedWeight = SPEED_WEIGHT) => {
	const result = computeStandings(rounds);
	const measurements = result.standings.map(standing => ({
		minifierName: standing.name,
		bytes: standing.totalBytes,
		time: standing.totalTime,
		roundWins: standing.wins,
		averageRank: standing.averageRank,
	}));
	return {
		...result,
		artifactCount: rounds.length,
		totals: scoreMeasurements(measurements, speedWeight),
	};
};
