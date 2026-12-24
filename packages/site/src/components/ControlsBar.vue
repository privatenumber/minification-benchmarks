<script setup lang="ts">
import { computed } from 'vue';
import type {
	ColorResolver,
	FormatFilter,
	MinifierMetadata,
	SizeMetric,
} from '../types.ts';
import { metricLabels, speedWeightPresets } from '../utils/scoring.ts';

const formats = ['all', 'cjs', 'esm'] as const;

const props = defineProps<{
	format: FormatFilter;
	mixedFormats: boolean;
	artifactCount: number;
	availableMetrics: SizeMetric[];
	metric: SizeMetric;
	speedWeight: number;
	minifiers: MinifierMetadata[];
	activeMinifierNames: string[];
	completeCorpusNames: string[];
	getMinifierColor: ColorResolver;
}>();

const emit = defineEmits<{
	'update:format': [value: FormatFilter];
	'update:metric': [value: SizeMetric];
	'update:speedWeight': [value: number];
	'update:activeMinifierNames': [value: string[]];
}>();

const activeSet = computed(() => new Set(props.activeMinifierNames));

const tradeOffDescription = computed(() => {
	if (props.speedWeight <= 0) {
		return 'Size only (minification speed ignored)';
	}
	const equivalentPercentFor10x = props.speedWeight * Math.log2(10);
	return `10x faster ~ ${equivalentPercentFor10x.toFixed(1)}% smaller`;
});

const handleSliderInput = (event: Event) => {
	const target = event.target as HTMLInputElement;
	emit('update:speedWeight', Number(target.value));
};

const toggleMinifier = (name: string) => {
	const next = new Set(props.activeMinifierNames);
	if (next.has(name)) {
		if (next.size <= 1) {
			return;
		}
		next.delete(name);
	} else {
		next.add(name);
	}
	emit(
		'update:activeMinifierNames',
		props.minifiers.map(minifier => minifier.name).filter(item => next.has(item)),
	);
};

type SubsetPreset = 'all' | 'complete' | 'native' | 'managed' | 'modern';

const modernNames = new Set([
	'oxc-minify',
	'@swc/core',
	'esbuild',
	'bun',
	'@tdewolff/minify',
]);

const applySubset = (preset: SubsetPreset) => {
	let selected: string[];
	switch (preset) {
		case 'all': {
			selected = props.minifiers.map(minifier => minifier.name);
			break;
		}
		case 'complete': {
			selected = [...props.completeCorpusNames];
			break;
		}
		case 'native': {
			selected = props.minifiers
				.filter(minifier => minifier.runtimeGroup === 'native')
				.map(minifier => minifier.name);
			break;
		}
		case 'managed': {
			selected = props.minifiers
				.filter(minifier => minifier.runtimeGroup === 'managed')
				.map(minifier => minifier.name);
			break;
		}
		case 'modern': {
			selected = props.minifiers
				.filter(minifier => modernNames.has(minifier.name))
				.map(minifier => minifier.name);
			break;
		}
		default: {
			selected = props.minifiers.map(minifier => minifier.name);
		}
	}

	if (selected.length > 0) {
		emit('update:activeMinifierNames', selected);
	}
};

const isSubsetActive = computed(() => props.activeMinifierNames.length < props.minifiers.length);
</script>

<template>
	<section
		class="editorial-card p-4 sm:p-5"
		aria-label="Benchmark Controls"
	>
		<div class="grid gap-5 lg:grid-cols-12">
			<!-- Size Metric -->
			<div class="space-y-2 lg:col-span-4">
				<div class="flex items-center justify-between">
					<span class="text-xs font-semibold tracking-wider text-[var(--ink-muted)] uppercase">
						Size Metric
					</span>
					<span class="font-mono text-[11px] text-[var(--ink-muted)]">
						{{ availableMetrics.length }} available
					</span>
				</div>
				<div class="seg-group">
					<button
						v-for="item in availableMetrics"
						:key="item"
						type="button"
						class="seg-btn"
						:class="metric === item ? 'seg-btn-active' : ''"
						@click="emit('update:metric', item)"
					>
						{{ metricLabels[item] }}
					</button>
				</div>
				<p class="text-xs text-[var(--ink-muted)]">
					Scores and Pareto frontiers recompute live for the selected metric.
				</p>
			</div>

			<!-- Live Size-vs-Speed Trade-off Slider (k) -->
			<div class="space-y-2.5 lg:col-span-8">
				<div class="flex flex-wrap items-baseline justify-between gap-2">
					<div class="flex flex-wrap items-center gap-2">
						<label
							for="speed-weight-slider"
							class="text-xs font-semibold tracking-wider text-[var(--ink-muted)] uppercase"
						>
							Size vs. Speed Weight
						</label>
						<span
							class="rounded-md bg-[var(--surface-subtle)] px-2 py-0.5
								font-mono text-xs font-semibold tabular-nums"
						>
							k = {{ speedWeight.toFixed(2) }}
						</span>
						<span class="text-xs text-[var(--ink-secondary)] tabular-nums">
							{{ tradeOffDescription }}
						</span>
					</div>
					<code class="text-[11px] text-[var(--ink-muted)]">
						score = (% above smallest) + k * log2(time / fastest)
					</code>
				</div>

				<div class="flex flex-col gap-2.5 sm:flex-row sm:items-center">
					<div class="flex-1">
						<input
							id="speed-weight-slider"
							type="range"
							min="0"
							max="4"
							step="0.05"
							:value="speedWeight"
							class="range-slider"
							aria-label="Speed trade-off weight k"
							@input="handleSliderInput"
						>
						<div
							class="mt-1 flex justify-between font-mono text-[10px]
								text-[var(--ink-muted)] tabular-nums"
						>
							<span>0.0</span>
							<span>1.0</span>
							<span>2.0</span>
							<span>3.0</span>
							<span>4.0</span>
						</div>
					</div>
					<div class="flex flex-wrap gap-1.5 sm:shrink-0">
						<button
							v-for="preset in speedWeightPresets"
							:key="preset.label"
							type="button"
							:title="preset.description"
							class="chip-btn tabular-nums"
							:class="Math.abs(speedWeight - preset.value) < 0.001 ? 'chip-btn-active' : ''"
							@click="emit('update:speedWeight', preset.value)"
						>
							{{ preset.label }}
							<span class="ml-0.5 font-mono text-[10px] opacity-80">
								({{ preset.value }})
							</span>
						</button>
					</div>
				</div>
			</div>
		</div>

		<div
			v-if="mixedFormats"
			role="group"
			aria-label="Artifact format"
			class="mt-4 flex flex-wrap items-center gap-3"
		>
			<span class="text-xs font-semibold tracking-wider text-[var(--ink-muted)] uppercase">
				Format
			</span>
			<div class="seg-group">
				<button
					v-for="item in formats"
					:key="item"
					type="button"
					class="seg-btn"
					:aria-pressed="format === item"
					:class="format === item ? 'seg-btn-active' : ''"
					@click="emit('update:format', item)"
				>
					{{ item === 'all' ? 'All' : item.toUpperCase() }}
				</button>
			</div>
			<span class="text-xs text-[var(--ink-muted)]">
				{{ artifactCount }} artifacts · History has its own selector.
			</span>
		</div>

		<!-- Minifier Subset / Head-to-Head Filter -->
		<div class="mt-5 border-t border-[var(--border)] pt-4">
			<div class="mb-2.5 flex flex-wrap items-center justify-between gap-2">
				<div class="flex items-center gap-2">
					<span class="text-xs font-semibold tracking-wider text-[var(--ink-muted)] uppercase">
						Minifier Subset
					</span>
					<span class="font-mono text-xs text-[var(--ink-secondary)] tabular-nums">
						{{ activeMinifierNames.length }} / {{ minifiers.length }} active
					</span>
				</div>
				<div class="flex flex-wrap items-center gap-1.5">
					<button
						type="button"
						class="btn-mini"
						@click="applySubset('all')"
					>
						All ({{ minifiers.length }})
					</button>
					<button
						type="button"
						class="btn-mini"
						:disabled="completeCorpusNames.length === 0"
						@click="applySubset('complete')"
					>
						Complete {{ artifactCount }}/{{ artifactCount }} ({{ completeCorpusNames.length }})
					</button>
					<button
						type="button"
						class="btn-mini"
						@click="applySubset('native')"
					>
						Native (Rust/Go/Zig/C)
					</button>
					<button
						type="button"
						class="btn-mini"
						@click="applySubset('managed')"
					>
						JS / JVM / PHP
					</button>
					<button
						type="button"
						class="btn-mini"
						@click="applySubset('modern')"
					>
						Modern 5
					</button>
				</div>
			</div>

			<div class="flex flex-wrap gap-1.5">
				<button
					v-for="minifier in minifiers"
					:key="minifier.name"
					type="button"
					:aria-pressed="activeSet.has(minifier.name)"
					class="pill-toggle"
					:class="activeSet.has(minifier.name)
						? 'pill-toggle-active'
						: 'pill-toggle-inactive'"
					@click="toggleMinifier(minifier.name)"
				>
					<span
						class="h-2 w-2 shrink-0 rounded-full"
						:style="{ backgroundColor: getMinifierColor(minifier) }"
					/>
					<span class="font-medium">{{ minifier.shortName }}</span>
					<span class="font-mono text-[10px] text-[var(--ink-muted)]">
						{{ minifier.language }}
					</span>
				</button>
			</div>

			<p
				v-if="isSubsetActive"
				class="mt-2.5 text-xs text-[var(--ink-secondary)]"
			>
				Removing the smallest output changes the size baseline,
				but the speed penalty between two tools still depends only on their time ratio.
			</p>
		</div>
	</section>
</template>
