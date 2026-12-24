<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ColorResolver, MinifierMetadata, SizeMetric } from '../types.ts';
import {
	metricShortLabels,
	type EvaluationResult,
	type RankedStanding,
	type ScatterPoint,
} from '../utils/scoring.ts';
import {
	formatBytes,
	formatMilliseconds,
	formatPercentOverhead,
	formatScore,
	formatSpeedRatio,
} from '../utils/format.ts';

const props = defineProps<{
	evaluation: EvaluationResult;
	metric: SizeMetric;
	speedWeight: number;
	minifiersByName: Record<string, MinifierMetadata>;
	selectedMinifier: string | null;
	getMinifierColor: ColorResolver;
}>();

const emit = defineEmits<{
	selectMinifier: [name: string | null];
}>();

type SortColumn = (
	'rank'
	| 'wins'
	| 'averageRank'
	| 'averageScore'
	| 'paretoCount'
	| 'corpusBytes'
	| 'corpusTime'
);

const sortColumn = ref<SortColumn>('rank');
const sortDirection = ref<'asc' | 'desc'>('asc');

const toggleSort = (column: SortColumn) => {
	if (sortColumn.value === column) {
		sortDirection.value = sortDirection.value === 'asc' ? 'desc' : 'asc';
	} else {
		sortColumn.value = column;
		const defaultDescending = column === 'wins' || column === 'paretoCount';
		sortDirection.value = defaultDescending ? 'desc' : 'asc';
	}
};

const getStandingValue = (row: RankedStanding, column: SortColumn) => {
	if (column === 'corpusBytes') {
		return row.corpus.bytes;
	}
	if (column === 'corpusTime') {
		return row.corpus.time;
	}
	return row[column] ?? 0;
};

const sortedStandings = computed(() => {
	const direction = sortDirection.value === 'asc' ? 1 : -1;
	const column = sortColumn.value;
	return props.evaluation.standings.toSorted((a, b) => (
		(getStandingValue(a, column) - getStandingValue(b, column)) * direction || a.rank - b.rank
	));
});

const runnerUp = computed(() => props.evaluation.standings[1]);

const smallestCorpus = computed<ScatterPoint | null>(() => {
	const { points } = props.evaluation.corpus;
	if (points.length === 0) {
		return null;
	}
	let best = points[0];
	for (const point of points) {
		if (point.bytes < best.bytes) {
			best = point;
		}
	}
	return best;
});

const fastestCorpus = computed<ScatterPoint | null>(() => {
	const { points } = props.evaluation.corpus;
	if (points.length === 0) {
		return null;
	}
	let best = points[0];
	for (const point of points) {
		if (point.time < best.time) {
			best = point;
		}
	}
	return best;
});

const totalArtifacts = computed(() => props.evaluation.artifacts.length);

const sortArrow = (column: SortColumn) => {
	if (sortColumn.value !== column) {
		return '';
	}
	return sortDirection.value === 'asc' ? ' ▲' : ' ▼';
};

const handleRowClick = (name: string) => {
	emit('selectMinifier', props.selectedMinifier === name ? null : name);
};

const getDotStyle = (name: string) => ({
	backgroundColor: props.getMinifierColor(props.minifiersByName[name]),
});

const getWinBarStyle = (row: RankedStanding) => ({
	width: `${totalArtifacts.value > 0 ? (row.wins / totalArtifacts.value) * 100 : 0}%`,
	backgroundColor: props.getMinifierColor(props.minifiersByName[row.name]),
});

</script>

<template>
	<section
		class="space-y-4"
		aria-label="Standings and Champion"
	>
		<!-- Summary Metric Strip -->
		<div class="grid gap-3 sm:grid-cols-3">
			<!-- Champion Card -->
			<div class="editorial-card p-4">
				<div class="flex items-center justify-between gap-2">
					<span class="text-[11px] font-semibold tracking-wider text-[var(--ink-muted)] uppercase">
						Champion (k={{ speedWeight.toFixed(2) }})
					</span>
					<span
						v-if="evaluation.champion"
						class="badge-winner rounded-full px-2 py-0.5
							font-mono text-[11px] font-semibold tabular-nums"
					>
						{{ evaluation.champion.wins }} / {{ totalArtifacts }} wins
					</span>
				</div>
				<div
					v-if="evaluation.champion"
					class="mt-2"
				>
					<div class="flex items-center gap-2">
						<span
							class="h-2.5 w-2.5 shrink-0 rounded-full"
							:style="getDotStyle(evaluation.champion.name)"
						/>
						<span class="truncate text-lg font-semibold">
							{{ minifiersByName[evaluation.champion.name]?.shortName ?? evaluation.champion.name }}
						</span>
						<span class="font-mono text-xs text-[var(--ink-muted)]">
							v{{ minifiersByName[evaluation.champion.name]?.version }}
						</span>
					</div>
					<div
						class="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5
							font-mono text-xs text-[var(--ink-secondary)] tabular-nums"
					>
						<span>Avg rank {{ evaluation.champion.averageRank.toFixed(2) }}</span>
						<span>Pareto {{ evaluation.champion.paretoCount }}/{{ totalArtifacts }}</span>
						<span
							v-if="runnerUp"
							class="text-[var(--ink-muted)]"
						>
							#2 {{ minifiersByName[runnerUp.name]?.shortName ?? runnerUp.name }}
							({{ runnerUp.wins }}w)
						</span>
					</div>
				</div>
				<div
					v-else
					class="mt-2 text-sm text-[var(--ink-muted)]"
				>
					No eligible minifier in active subset.
				</div>
			</div>

			<!-- Smallest Full-Corpus Card -->
			<div class="editorial-card p-4">
				<div class="flex items-center justify-between gap-2">
					<span class="text-[11px] font-semibold tracking-wider text-[var(--ink-muted)] uppercase">
						Smallest Corpus ({{ metricShortLabels[metric] }})
					</span>
					<span
						v-if="smallestCorpus && typeof smallestCorpus.percentVsOriginal === 'number'"
						class="font-mono text-[11px] text-[var(--ink-muted)] tabular-nums"
					>
						{{ smallestCorpus.percentVsOriginal.toFixed(1) }}% vs orig
					</span>
				</div>
				<div
					v-if="smallestCorpus"
					class="mt-2"
				>
					<div class="flex items-center gap-2">
						<span
							class="h-2.5 w-2.5 shrink-0 rounded-full"
							:style="getDotStyle(smallestCorpus.name)"
						/>
						<span class="truncate text-lg font-semibold">
							{{ minifiersByName[smallestCorpus.name]?.shortName ?? smallestCorpus.name }}
						</span>
					</div>
					<div
						class="mt-1.5 flex flex-wrap gap-x-3 font-mono text-xs
							text-[var(--ink-secondary)] tabular-nums"
					>
						<span>{{ formatBytes(smallestCorpus.bytes) }}</span>
						<span>{{ formatMilliseconds(smallestCorpus.time) }}</span>
						<span class="text-[var(--ink-muted)]">
							{{ totalArtifacts }}/{{ totalArtifacts }} artifacts
						</span>
					</div>
				</div>
				<div
					v-else
					class="mt-2 text-sm text-[var(--ink-muted)]"
				>
					No active minifier completed all {{ totalArtifacts }} artifacts.
				</div>
			</div>

			<!-- Fastest Full-Corpus Card -->
			<div class="editorial-card p-4">
				<div class="flex items-center justify-between gap-2">
					<span class="text-[11px] font-semibold tracking-wider text-[var(--ink-muted)] uppercase">
						Fastest Corpus ({{ totalArtifacts }}/{{ totalArtifacts }})
					</span>
					<span
						v-if="fastestCorpus"
						class="font-mono text-[11px] text-[var(--ink-muted)] tabular-nums"
					>
						{{ formatPercentOverhead(fastestCorpus.pctAboveSmallest) }} size
					</span>
				</div>
				<div
					v-if="fastestCorpus"
					class="mt-2"
				>
					<div class="flex items-center gap-2">
						<span
							class="h-2.5 w-2.5 shrink-0 rounded-full"
							:style="getDotStyle(fastestCorpus.name)"
						/>
						<span class="truncate text-lg font-semibold">
							{{ minifiersByName[fastestCorpus.name]?.shortName ?? fastestCorpus.name }}
						</span>
					</div>
					<div
						class="mt-1.5 flex flex-wrap gap-x-3 font-mono text-xs
							text-[var(--ink-secondary)] tabular-nums"
					>
						<span>{{ formatMilliseconds(fastestCorpus.time) }}</span>
						<span>{{ formatBytes(fastestCorpus.bytes) }}</span>
						<span class="text-[var(--ink-muted)]">
							{{ minifiersByName[fastestCorpus.name]?.language }}
						</span>
					</div>
				</div>
				<div
					v-else
					class="mt-2 text-sm text-[var(--ink-muted)]"
				>
					No active minifier completed all {{ totalArtifacts }} artifacts.
				</div>
			</div>
		</div>

		<!-- Full Ranked Standings Table -->
		<div class="editorial-card overflow-hidden">
			<div
				class="flex flex-wrap items-center justify-between gap-2
					border-b border-[var(--border)] px-4 py-3 sm:px-5"
			>
				<div>
					<h2 class="text-sm font-semibold">
						Ranked Standings
					</h2>
					<p class="text-xs text-[var(--ink-muted)]">
						Only tools that finished all {{ totalArtifacts }} artifacts qualify.
						Wins decide the rank, then average rank and name.
					</p>
				</div>
				<button
					v-if="selectedMinifier"
					type="button"
					class="btn-subtle"
					@click="emit('selectMinifier', null)"
				>
					Clear highlight ({{ minifiersByName[selectedMinifier]?.shortName ?? selectedMinifier }})
				</button>
			</div>

			<div class="overflow-x-auto">
				<table class="w-full border-collapse text-left text-xs">
					<thead>
						<tr
							class="border-b border-[var(--border)] bg-[var(--surface-subtle)]
								text-[11px] font-semibold text-[var(--ink-muted)]"
						>
							<th
								class="th-sort pl-4"
								@click="toggleSort('rank')"
							>
								#{{ sortArrow('rank') }}
							</th>
							<th class="px-3 py-2.5">
								Minifier
							</th>
							<th
								class="th-sort text-right"
								@click="toggleSort('wins')"
							>
								Wins{{ sortArrow('wins') }}
							</th>
							<th
								class="th-sort text-right"
								@click="toggleSort('averageRank')"
							>
								Avg Rank{{ sortArrow('averageRank') }}
							</th>
							<th
								class="th-sort text-right"
								@click="toggleSort('averageScore')"
							>
								Avg Score{{ sortArrow('averageScore') }}
							</th>
							<th
								class="th-sort text-right"
								@click="toggleSort('paretoCount')"
							>
								Pareto{{ sortArrow('paretoCount') }}
							</th>
							<th
								class="th-sort text-right"
								@click="toggleSort('corpusBytes')"
							>
								Corpus {{ metricShortLabels[metric] }}{{ sortArrow('corpusBytes') }}
							</th>
							<th
								class="th-sort text-right"
								@click="toggleSort('corpusTime')"
							>
								Corpus Time{{ sortArrow('corpusTime') }}
							</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-[var(--border)]">
						<tr
							v-for="row in sortedStandings"
							:key="row.name"
							class="cursor-pointer transition-colors"
							:class="selectedMinifier === row.name
								? 'bg-[var(--surface-hover)]'
								: 'hover:bg-[var(--surface-subtle)]'"
							@click="handleRowClick(row.name)"
						>
							<td class="px-4 py-2.5 font-mono text-[var(--ink-muted)] tabular-nums">
								<span
									v-if="row.name === evaluation.champion?.name"
									class="badge-winner inline-flex h-5 w-5 items-center
										justify-center rounded-full font-semibold"
								>
									1
								</span>
								<span v-else>{{ row.rank }}</span>
							</td>
							<td class="px-3 py-2.5">
								<div class="flex flex-wrap items-center gap-1.5">
									<span
										class="h-2 w-2 shrink-0 rounded-full"
										:style="getDotStyle(row.name)"
									/>
									<a
										:href="minifiersByName[row.name]?.sourceUrl"
										target="_blank"
										rel="noopener noreferrer"
										class="font-medium hover:underline"
										@click.stop
									>
										{{ minifiersByName[row.name]?.shortName ?? row.name }}
									</a>
									<span class="font-mono text-[10px] text-[var(--ink-muted)]">
										v{{ minifiersByName[row.name]?.version }}
									</span>
									<span
										class="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5
											font-mono text-[10px] text-[var(--ink-muted)]"
									>
										{{ minifiersByName[row.name]?.language }}
									</span>
									<span
										v-if="row.corpus.pareto"
										title="Pareto-optimal on full corpus"
										class="badge-winner rounded px-1.5 py-0.5 font-mono text-[10px]"
									>
										◆ Pareto
									</span>
								</div>
							</td>
							<td class="px-3 py-2.5 text-right font-mono tabular-nums">
								<div class="inline-flex items-center justify-end gap-2">
									<div
										class="hidden h-1.5 w-14 overflow-hidden rounded-full
											bg-[var(--surface-subtle)] sm:block"
									>
										<div
											class="h-full rounded-full transition-all"
											:style="getWinBarStyle(row)"
										/>
									</div>
									<span :class="row.wins > 0 ? 'font-semibold' : 'text-[var(--ink-muted)]'">
										{{ row.wins }}
									</span>
								</div>
							</td>
							<td class="px-3 py-2.5 text-right font-mono text-[var(--ink-secondary)] tabular-nums">
								{{ Number.isFinite(row.averageRank) ? row.averageRank.toFixed(2) : '-' }}
							</td>
							<td class="px-3 py-2.5 text-right font-mono text-[var(--ink-secondary)] tabular-nums">
								{{ row.averageScore === null ? '-' : formatScore(row.averageScore) }}
							</td>
							<td class="px-3 py-2.5 text-right font-mono text-[var(--ink-secondary)] tabular-nums">
								{{ row.paretoCount }}/{{ totalArtifacts }}
							</td>
							<td class="px-3 py-2.5 text-right font-mono tabular-nums">
								<span>{{ formatBytes(row.corpus.bytes) }}</span>
								<span class="ml-1 text-[10px] text-[var(--ink-muted)]">
									{{ formatPercentOverhead(row.corpus.pctAboveSmallest) }}
								</span>
							</td>
							<td class="px-3 py-2.5 text-right font-mono tabular-nums">
								<span>{{ formatMilliseconds(row.corpus.time) }}</span>
								<span class="ml-1 text-[10px] text-[var(--ink-muted)]">
									{{ formatSpeedRatio(row.corpus.speedRatio) }}
								</span>
							</td>
						</tr>
					</tbody>
				</table>
			</div>
			<div
				v-if="evaluation.incomplete.length > 0"
				class="flex flex-wrap items-center gap-2 border-t border-[var(--border)]
					px-4 py-3 text-xs sm:px-5"
			>
				<h3 class="font-semibold">
					Incomplete (unranked)
				</h3>
				<button
					v-for="item in evaluation.corpus.excluded"
					:key="item.name"
					type="button"
					class="rounded px-2 py-1 tabular-nums"
					:class="item.isError ? 'badge-error' : 'badge-timeout'"
					:aria-pressed="selectedMinifier === item.name"
					@click="handleRowClick(item.name)"
				>
					{{ minifiersByName[item.name]?.shortName ?? item.name }}
					· {{ item.passed }}/{{ item.total }} · {{ item.reason }}
				</button>
			</div>
		</div>
	</section>
</template>
