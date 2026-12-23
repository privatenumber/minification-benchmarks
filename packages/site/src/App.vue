<script setup lang="ts">
import { computed, ref } from 'vue';
import { SPEED_WEIGHT } from '@minification-benchmarks/data/scoring';
import { siteData } from './site-data.ts';
import type { FormatFilter, MinifierMetadata, SizeMetric } from './types.ts';
import { evaluateBenchmarks, getMetricBytes } from './utils/scoring.ts';
import { useTheme } from './composables/use-theme.ts';
import SiteHeader from './components/SiteHeader.vue';
import ControlsBar from './components/ControlsBar.vue';
import ParetoChart from './components/ParetoChart.vue';
import ChampionSummary from './components/ChampionSummary.vue';
import HistoryChart from './components/HistoryChart.vue';
import ArtifactMatrix from './components/ArtifactMatrix.vue';

const { isDark, toggleTheme, getMinifierColor } = useTheme();

const metric = ref<SizeMetric>('minzipped');
const speedWeight = ref<number>(SPEED_WEIGHT);
const scope = ref<string>('corpus');
const format = ref<FormatFilter>('all');
const mixedFormats = new Set(siteData.artifacts.map(artifact => artifact.format)).size > 1;
const artifacts = computed(() => siteData.artifacts.filter(artifact => (
	format.value === 'all' || artifact.format === format.value
)));
const updateFormat = (value: FormatFilter) => {
	format.value = value;
	if (!artifacts.value.some(artifact => artifact.name === scope.value)) {
		scope.value = 'corpus';
	}
};

const selectedMinifier = ref<string | null>(null);
const activeMinifierNames = ref<string[]>(
	siteData.minifiers.map(minifier => minifier.name),
);

const minifiersByName = computed<Record<string, MinifierMetadata>>(() => {
	const lookup: Record<string, MinifierMetadata> = {};
	for (const minifier of siteData.minifiers) {
		lookup[minifier.name] = minifier;
	}
	return lookup;
});

const completeCorpusNames = computed(() => (
	siteData.minifiers
		.filter(minifier => artifacts.value.every((artifact) => {
			const data = artifact.results[minifier.name]?.data;
			return data && getMetricBytes(data, metric.value) !== undefined;
		}))
		.map(minifier => minifier.name)
));

const evaluation = computed(() => evaluateBenchmarks(
	artifacts.value,
	activeMinifierNames.value,
	metric.value,
	speedWeight.value,
));

const paretoSectionElement = ref<HTMLElement | null>(null);

const handleFocusArtifact = (artifactName: string) => {
	scope.value = artifactName;
	paretoSectionElement.value?.scrollIntoView({
		behavior: 'smooth',
		block: 'start',
	});
};
</script>

<template>
	<div class="min-h-screen bg-[var(--canvas)] text-[var(--ink)]">
		<SiteHeader
			:site-data="siteData"
			:is-dark="isDark"
			@toggle-theme="toggleTheme"
		/>

		<main class="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
			<ControlsBar
				v-model:metric="metric"
				v-model:speed-weight="speedWeight"
				v-model:active-minifier-names="activeMinifierNames"
				:format="format"
				:mixed-formats="mixedFormats"
				:artifact-count="artifacts.length"
				:available-metrics="siteData.availableMetrics"
				:minifiers="siteData.minifiers"
				:complete-corpus-names="completeCorpusNames"
				:get-minifier-color="getMinifierColor"
				@update:format="updateFormat"
			/>

			<div
				ref="paretoSectionElement"
				class="scroll-mt-4"
			>
				<ParetoChart
					v-model:scope="scope"
					:evaluation="evaluation"
					:artifacts="artifacts"
					:metric="metric"
					:speed-weight="speedWeight"
					:minifiers-by-name="minifiersByName"
					:selected-minifier="selectedMinifier"
					:get-minifier-color="getMinifierColor"
					@select-minifier="selectedMinifier = $event"
				/>
			</div>

			<ChampionSummary
				:evaluation="evaluation"
				:metric="metric"
				:speed-weight="speedWeight"
				:minifiers-by-name="minifiersByName"
				:selected-minifier="selectedMinifier"
				:get-minifier-color="getMinifierColor"
				@select-minifier="selectedMinifier = $event"
			/>

			<HistoryChart
				:site-data="siteData"
				:minifiers-by-name="minifiersByName"
				:selected-minifier="selectedMinifier"
				:get-minifier-color="getMinifierColor"
			/>

			<ArtifactMatrix
				:key="format"
				:evaluation="evaluation"
				:metric="metric"
				:speed-weight="speedWeight"
				:minifiers-by-name="minifiersByName"
				:selected-minifier="selectedMinifier"
				:get-minifier-color="getMinifierColor"
				@focus-artifact="handleFocusArtifact"
				@select-minifier="selectedMinifier = $event"
			/>
		</main>

		<footer class="mt-8 border-t border-[var(--border)] bg-[var(--surface)] py-6">
			<div
				class="mx-auto flex max-w-7xl flex-col gap-2 px-4 text-xs
					text-[var(--ink-muted)] sm:flex-row sm:items-center
					sm:justify-between sm:px-6 lg:px-8"
			>
				<p>
					Data sourced from
					<a
						href="https://github.com/privatenumber/minification-benchmarks/blob/master/packages/data/data/data.json"
						target="_blank"
						rel="noopener noreferrer"
						class="link-subtle"
					>packages/data/data/data.json</a>.
					Timings are measured on GitHub Actions ubuntu-latest runners.
				</p>
				<p class="font-mono">
					Score: (% above smallest) + k * log2(time / fastest)
				</p>
			</div>
		</footer>
	</div>
</template>
