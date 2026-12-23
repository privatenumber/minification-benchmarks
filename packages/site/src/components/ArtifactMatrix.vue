<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ColorResolver, MinifierMetadata, SizeMetric } from '../types.ts';
import {
	metricShortLabels,
	type ArtifactScoredEntry,
	type EvaluationResult,
	type StandingRow,
} from '../utils/scoring.ts';
import {
	formatBytes,
	formatMilliseconds,
	formatPercentOverhead,
	formatScore,
	formatSpeedRatio,
} from '../utils/format.ts';

type CellMode = 'size' | 'time' | 'score';

const props = defineProps<{
	evaluation: EvaluationResult;
	metric: SizeMetric;
	speedWeight: number;
	minifiersByName: Record<string, MinifierMetadata>;
	selectedMinifier: string | null;
	getMinifierColor: ColorResolver;
}>();

const emit = defineEmits<{
	focusArtifact: [artifactName: string];
	selectMinifier: [name: string | null];
}>();

const cellMode = ref<CellMode>('size');
const sortKey = ref<string>('rank');
const sortDirection = ref<'asc' | 'desc'>('asc');
const showFailureLog = ref(false);
const inspectedFailure = ref<{
	artifactName: string;
	minifierName: string;
	entry: ArtifactScoredEntry;
} | null>(null);

const toggleSort = (key: string) => {
	if (sortKey.value === key) {
		sortDirection.value = sortDirection.value === 'asc' ? 'desc' : 'asc';
	} else {
		sortKey.value = key;
		const defaultDescending = key === 'wins' || key === 'passed' || key === 'pareto';
		sortDirection.value = defaultDescending ? 'desc' : 'asc';
	}
};

const getArtifactCellSortValue = (entry: ArtifactScoredEntry | undefined): number => {
	if (!entry || entry.error) {
		return Number.POSITIVE_INFINITY;
	}
	if (cellMode.value === 'time') {
		return entry.time;
	}
	if (cellMode.value === 'score') {
		return entry.score;
	}
	return entry.bytes;
};

const getRowSortNumber = (row: StandingRow, key: string): number | null => {
	switch (key) {
		case 'rank': {
			return row.rank;
		}
		case 'passed': {
			return row.completedRounds;
		}
		case 'wins': {
			return row.wins;
		}
		case 'pareto': {
			return row.paretoCount;
		}
		default: {
			return null;
		}
	}
};

const sortedRows = computed(() => {
	const direction = sortDirection.value === 'asc' ? 1 : -1;
	const key = sortKey.value;

	return props.evaluation.allStandings.toSorted((a, b) => {
		const summaryA = getRowSortNumber(a, key);
		const summaryB = getRowSortNumber(b, key);
		if (summaryA !== null && summaryB !== null) {
			return (summaryA - summaryB) * direction || a.rank - b.rank;
		}

		const evaluatedArtifact = props.evaluation.artifactsByName[key];
		if (!evaluatedArtifact) {
			return a.rank - b.rank;
		}
		const valueA = getArtifactCellSortValue(evaluatedArtifact.entriesByMinifier[a.name]);
		const valueB = getArtifactCellSortValue(evaluatedArtifact.entriesByMinifier[b.name]);
		if (valueA !== valueB) {
			if (!Number.isFinite(valueA)) {
				return 1;
			}
			if (!Number.isFinite(valueB)) {
				return -1;
			}
			return (valueA - valueB) * direction;
		}
		return a.rank - b.rank;
	});
});

type FailureRow = {
	artifactName: string;
	minifierName: string;
	version: string;
	isTimeout: boolean;
	stage: string;
	message: string;
};

const allFailures = computed<FailureRow[]>(() => {
	const failures: FailureRow[] = [];
	for (const evaluated of props.evaluation.artifacts) {
		for (const entry of evaluated.entries) {
			if (!entry.error) {
				continue;
			}
			failures.push({
				artifactName: evaluated.artifact.name,
				minifierName: entry.minifierName,
				version: entry.version,
				isTimeout: entry.error.isTimeout,
				stage: entry.error.isTimeout ? 'timeout' : (entry.error.stage ?? 'error'),
				message: entry.error.message,
			});
		}
	}
	return failures;
});

const sortIndicator = (key: string) => {
	if (sortKey.value !== key) {
		return '';
	}
	return sortDirection.value === 'asc' ? ' ▲' : ' ▼';
};

const handleInspectFailure = (artifactName: string, entry: ArtifactScoredEntry) => {
	if (!entry.error) {
		return;
	}
	if (
		inspectedFailure.value?.artifactName === artifactName
		&& inspectedFailure.value?.minifierName === entry.minifierName
	) {
		inspectedFailure.value = null;
	} else {
		inspectedFailure.value = {
			artifactName,
			minifierName: entry.minifierName,
			entry,
		};
	}
};

const isCellBest = (entry: ArtifactScoredEntry | undefined) => {
	if (!entry || entry.error) {
		return false;
	}
	if (cellMode.value === 'size') {
		return entry.isSmallest;
	}
	if (cellMode.value === 'time') {
		return entry.isFastest;
	}
	return entry.isWinner;
};

const getDotStyle = (name: string) => ({
	backgroundColor: props.getMinifierColor(props.minifiersByName[name]),
});

const getPrimaryCellText = (entry: ArtifactScoredEntry) => {
	if (entry.error) {
		return entry.error.isTimeout ? 'Timeout' : 'Error';
	}
	if (cellMode.value === 'size') {
		return formatBytes(entry.bytes);
	}
	if (cellMode.value === 'time') {
		return formatMilliseconds(entry.time);
	}
	return formatScore(entry.score);
};

const getSecondaryCellText = (entry: ArtifactScoredEntry) => {
	if (entry.error) {
		return entry.error.message;
	}
	if (cellMode.value === 'size') {
		return formatPercentOverhead(entry.pctAboveSmallest);
	}
	if (cellMode.value === 'time') {
		return formatSpeedRatio(entry.speedRatio);
	}
	return `#${entry.rank}`;
};
</script>

<template>
	<section
		class="editorial-card overflow-hidden"
		aria-label="Per-Artifact and Failure Matrix"
	>
		<!-- Header -->
		<div class="border-b border-[var(--border)] px-4 py-4 sm:px-5">
			<div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
				<div>
					<h2 class="text-base font-semibold">
						Per-Artifact &amp; Failure Matrix
					</h2>
					<p class="mt-0.5 text-xs text-[var(--ink-secondary)]">
						Click an artifact header to sort, click plot to open its Pareto chart,
						or click any Timeout/Error cell for details.
					</p>
				</div>

				<div class="seg-group">
					<button
						type="button"
						class="seg-btn"
						:class="cellMode === 'size' ? 'seg-btn-active' : ''"
						@click="cellMode = 'size'"
					>
						{{ metricShortLabels[metric] }} Size
					</button>
					<button
						type="button"
						class="seg-btn"
						:class="cellMode === 'time' ? 'seg-btn-active' : ''"
						@click="cellMode = 'time'"
					>
						Time
					</button>
					<button
						type="button"
						class="seg-btn"
						:class="cellMode === 'score' ? 'seg-btn-active' : ''"
						@click="cellMode = 'score'"
					>
						Score (k={{ speedWeight.toFixed(2) }})
					</button>
				</div>
			</div>

			<!-- Legend -->
			<div
				class="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1
					text-[11px] text-[var(--ink-muted)]"
			>
				<span class="inline-flex items-center gap-1.5">
					<span class="badge-winner inline-block h-2.5 w-2.5 rounded-xs ring-1 ring-current/30" />
					Best in column
				</span>
				<span class="inline-flex items-center gap-1">
					<span class="font-mono text-[var(--ink)]">◆</span>
					Pareto optimal
				</span>
				<span class="inline-flex items-center gap-1.5">
					<span class="badge-timeout rounded px-1.5 py-0.5 font-mono text-[10px]">
						Timeout
					</span>
					Exceeded 10 s limit
				</span>
				<span class="inline-flex items-center gap-1.5">
					<span class="badge-error rounded px-1.5 py-0.5 font-mono text-[10px]">
						Error
					</span>
					Minification or validation failure
				</span>
			</div>
		</div>

		<!-- Matrix Table -->
		<div class="overflow-x-auto">
			<table class="w-full border-collapse text-left text-xs">
				<thead>
					<tr
						class="border-b border-[var(--border)] bg-[var(--surface-subtle)]
							text-[11px] font-semibold text-[var(--ink-muted)]"
					>
						<th
							class="th-sort sticky left-0 z-10 border-r border-[var(--border)]
								bg-[var(--surface-subtle)] pl-4"
							@click="toggleSort('rank')"
						>
							Minifier{{ sortIndicator('rank') }}
						</th>
						<th
							class="th-sort px-2.5 text-right"
							@click="toggleSort('passed')"
						>
							Pass{{ sortIndicator('passed') }}
						</th>
						<th
							class="th-sort px-2.5 text-right"
							@click="toggleSort('wins')"
						>
							Wins{{ sortIndicator('wins') }}
						</th>
						<th
							class="th-sort border-r border-[var(--border)] px-2.5 text-right"
							@click="toggleSort('pareto')"
						>
							◆{{ sortIndicator('pareto') }}
						</th>
						<th
							v-for="evaluated in evaluation.artifacts"
							:key="evaluated.artifact.name"
							class="min-w-[92px] px-2.5 py-2 text-right select-none"
						>
							<div class="flex flex-col items-end gap-0.5">
								<button
									type="button"
									class="cursor-pointer font-semibold text-[var(--ink)] hover:underline"
									@click="toggleSort(evaluated.artifact.name)"
								>
									{{ evaluated.artifact.name }}{{ sortIndicator(evaluated.artifact.name) }}
								</button>
								<div
									class="flex items-center gap-1.5 font-mono text-[10px]
										font-normal whitespace-nowrap text-[var(--ink-muted)] tabular-nums"
								>
									<span>{{ formatBytes(evaluated.artifact.size) }}</span>
									<button
										type="button"
										:title="`Open ${evaluated.artifact.name} in Pareto plot`"
										class="cursor-pointer rounded border border-[var(--border)]
											px-1 text-[9px] hover:border-[var(--ink)] hover:text-[var(--ink)]"
										@click="emit('focusArtifact', evaluated.artifact.name)"
									>
										plot
									</button>
								</div>
							</div>
						</th>
					</tr>
				</thead>

				<tbody class="divide-y divide-[var(--border)]">
					<tr
						v-for="row in sortedRows"
						:key="row.name"
						class="transition-colors"
						:class="selectedMinifier === row.name
							? 'bg-[var(--surface-hover)]'
							: 'hover:bg-[var(--surface-subtle)]/60'"
					>
						<td
							class="sticky left-0 z-10 cursor-pointer border-r border-[var(--border)]
								px-4 py-2 whitespace-nowrap"
							:class="selectedMinifier === row.name
								? 'bg-[var(--surface-hover)]'
								: 'bg-[var(--surface)]'"
							@click="emit('selectMinifier', selectedMinifier === row.name ? null : row.name)"
						>
							<div class="flex items-center gap-2">
								<span
									class="h-2 w-2 shrink-0 rounded-full"
									:style="getDotStyle(row.name)"
								/>
								<span class="font-medium">
									{{ minifiersByName[row.name]?.shortName ?? row.name }}
								</span>
								<span
									v-if="!row.eligible"
									class="badge-error rounded px-1 py-0.5 font-mono text-[9px]"
								>
									Incomplete
								</span>
							</div>
						</td>

						<td
							class="px-2.5 py-2 text-right font-mono text-[11px]
								text-[var(--ink-secondary)] tabular-nums"
						>
							{{ row.completedRounds }}/{{ evaluation.artifacts.length }}
						</td>
						<td
							class="px-2.5 py-2 text-right font-mono text-[11px] tabular-nums"
							:class="row.wins > 0 ? 'font-semibold' : 'text-[var(--ink-muted)]'"
						>
							{{ row.wins }}
						</td>
						<td
							class="border-r border-[var(--border)] px-2.5 py-2 text-right
								font-mono text-[11px] text-[var(--ink-secondary)] tabular-nums"
						>
							{{ row.paretoCount }}
						</td>

						<td
							v-for="evaluated in evaluation.artifacts"
							:key="`${row.name}-${evaluated.artifact.name}`"
							class="px-2.5 py-2 text-right font-mono text-[11px] whitespace-nowrap tabular-nums"
							:class="isCellBest(evaluated.entriesByMinifier[row.name]) ? 'badge-winner' : ''"
						>
							<template v-if="evaluated.entriesByMinifier[row.name]">
								<button
									v-if="evaluated.entriesByMinifier[row.name].error"
									type="button"
									class="inline-flex cursor-pointer items-center gap-1 rounded
										px-1.5 py-0.5 text-[10px] font-medium"
									:class="evaluated.entriesByMinifier[row.name].error?.isTimeout
										? 'badge-timeout'
										: 'badge-error'"
									@click="handleInspectFailure(
										evaluated.artifact.name,
										evaluated.entriesByMinifier[row.name],
									)"
								>
									{{ evaluated.entriesByMinifier[row.name].error?.isTimeout
										? 'Timeout'
										: 'Error' }}
								</button>

								<div
									v-else
									class="flex flex-col items-end leading-tight"
								>
									<div class="flex items-center gap-1">
										<span
											v-if="evaluated.entriesByMinifier[row.name].pareto"
											title="On Pareto frontier for this artifact"
											class="text-[10px] opacity-85"
										>
											◆
										</span>
										<span
											:class="isCellBest(evaluated.entriesByMinifier[row.name])
												? 'font-semibold'
												: ''"
										>
											{{ getPrimaryCellText(evaluated.entriesByMinifier[row.name]) }}
										</span>
									</div>
									<span class="text-[10px] opacity-70">
										{{ getSecondaryCellText(evaluated.entriesByMinifier[row.name]) }}
									</span>
								</div>
							</template>
							<span
								v-else
								class="text-[var(--ink-muted)]"
							>
								-
							</span>
						</td>
					</tr>
				</tbody>
			</table>
		</div>

		<!-- Clicked failure inspector -->
		<div
			v-if="inspectedFailure"
			class="border-t border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-3 text-xs sm:px-5"
		>
			<div class="flex items-start justify-between gap-2">
				<div class="space-y-1">
					<div class="flex flex-wrap items-center gap-2">
						<span
							class="rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase"
							:class="inspectedFailure.entry.error?.isTimeout ? 'badge-timeout' : 'badge-error'"
						>
							{{ inspectedFailure.entry.error?.isTimeout
								? 'timeout'
								: (inspectedFailure.entry.error?.stage ?? 'error') }}
						</span>
						<span class="font-semibold">
							{{ inspectedFailure.minifierName }} v{{ inspectedFailure.entry.version }}
						</span>
						<span class="text-[var(--ink-muted)]">on</span>
						<span class="font-mono">{{ inspectedFailure.artifactName }}</span>
					</div>
					<p class="font-mono text-[11px] break-all text-[var(--ink-secondary)]">
						{{ inspectedFailure.entry.error?.message }}
					</p>
				</div>
				<button
					type="button"
					class="btn-mini"
					@click="inspectedFailure = null"
				>
					Close
				</button>
			</div>
		</div>

		<!-- Collapsible Full Failure Log -->
		<div
			v-if="allFailures.length > 0"
			class="border-t border-[var(--border)] px-4 py-3 sm:px-5"
		>
			<button
				type="button"
				class="flex cursor-pointer items-center gap-2 text-xs font-medium
					text-[var(--ink-secondary)] hover:text-[var(--ink)]"
				@click="showFailureLog = !showFailureLog"
			>
				<span>
					{{ showFailureLog ? 'Hide' : 'Show' }} failure &amp; timeout log
					({{ allFailures.length }} entries in active subset)
				</span>
				<span class="font-mono text-[10px]">{{ showFailureLog ? '▲' : '▼' }}</span>
			</button>

			<div
				v-if="showFailureLog"
				class="mt-3 overflow-x-auto"
			>
				<table class="w-full border-collapse text-left text-xs">
					<thead>
						<tr class="border-b border-[var(--border)] text-[11px] text-[var(--ink-muted)]">
							<th class="py-1.5 pr-3">
								Artifact
							</th>
							<th class="py-1.5 pr-3">
								Minifier
							</th>
							<th class="py-1.5 pr-3">
								Stage
							</th>
							<th class="py-1.5">
								Details
							</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-[var(--border)] font-mono text-[11px]">
						<tr
							v-for="(failure, index) in allFailures"
							:key="`${failure.artifactName}-${failure.minifierName}-${index}`"
						>
							<td class="py-1.5 pr-3">
								{{ failure.artifactName }}
							</td>
							<td class="py-1.5 pr-3 whitespace-nowrap text-[var(--ink-secondary)]">
								{{ minifiersByName[failure.minifierName]?.shortName ?? failure.minifierName }}
								<span class="text-[10px] text-[var(--ink-muted)]">
									v{{ failure.version }}
								</span>
							</td>
							<td class="py-1.5 pr-3">
								<span
									class="rounded px-1.5 py-0.5 text-[10px]"
									:class="failure.isTimeout ? 'badge-timeout' : 'badge-error'"
								>
									{{ failure.stage }}
								</span>
							</td>
							<td class="py-1.5 break-all text-[var(--ink-secondary)]">
								{{ failure.message }}
							</td>
						</tr>
					</tbody>
				</table>
			</div>
		</div>
	</section>
</template>
