<script setup lang="ts">
import {
	computed,
	ref,
	shallowRef,
	watch,
} from 'vue';
import type {
	ColorResolver,
	HistoryPoint,
	HistorySeries,
	MinifierMetadata,
	SiteData,
	SizeMetric,
} from '../types.ts';
import {
	formatBytes,
	formatExactBytes,
	formatMilliseconds,
	formatMonthYear,
	formatShortDate,
} from '../utils/format.ts';
import { getHistoryValue, type HistoryMode } from '../utils/history.ts';

const props = defineProps<{
	siteData: SiteData;
	minifiersByName: Record<string, MinifierMetadata>;
	selectedMinifier: string | null;
	getMinifierColor: ColorResolver;
}>();

const defaultCoreNames = new Set([
	'oxc-minify',
	'@swc/core',
	'@tdewolff/minify',
	'esbuild',
	'bun',
	'terser (no compress)',
]);

const mode = ref<HistoryMode>('minzipped');
const useLogTimeScale = ref(true);

const visibleMinifiers = ref<string[]>(
	props.siteData.minifiers
		.map(minifier => minifier.name)
		.filter(name => defaultCoreNames.has(name)),
);

const visibleSet = computed(() => new Set(visibleMinifiers.value));
const histories = import.meta.glob<HistorySeries>('../generated/history-*.json', { import: 'default' });
const artifactIndex = ref<number | null>(null);
const history = shallowRef<HistorySeries>(props.siteData.history);
const totalArtifacts = computed(() => (
	artifactIndex.value === null ? props.siteData.historyMeta.baselineArtifacts.length : 1
));
const historyStatus = ref('');

watch(artifactIndex, async (index, _, onCleanup) => {
	if (index === null) {
		history.value = props.siteData.history;
		historyStatus.value = '';
		return;
	}
	let selected = true;
	onCleanup(() => {
		selected = false;
	});
	history.value = {};
	historyStatus.value = 'Loading release history…';
	try {
		const series = await histories[`../generated/history-${index}.json`]();
		if (selected) {
			history.value = series;
			historyStatus.value = '';
		}
	} catch {
		if (selected) {
			historyStatus.value = 'Could not load this artifact’s history. Reload the page to try again.';
		}
	}
});

type ModeOption = {
	value: HistoryMode;
	label: string;
};

const modeOptions = computed<ModeOption[]>(() => {
	const options: ModeOption[] = [
		{
			value: 'minzipped',
			label: 'Minzipped (Gzip)',
		},
		{
			value: 'minified',
			label: 'Minified (Raw)',
		},
		{
			value: 'time',
			label: 'Time (ms)',
		},
		{
			value: 'ratio',
			label: 'Gzip % of Original',
		},
	];
	if (props.siteData.availableMetrics.includes('brotli')) {
		options.splice(2, 0, {
			value: 'brotli',
			label: 'Brotli',
		});
	}
	if (props.siteData.availableMetrics.includes('zstd')) {
		options.splice(3, 0, {
			value: 'zstd',
			label: 'Zstd',
		});
	}
	return options;
});

const chartWidth = 860;
const chartHeight = 370;
const padding = {
	top: 24,
	right: 132,
	bottom: 46,
	left: 74,
};
const plotWidth = chartWidth - padding.left - padding.right;
const plotHeight = chartHeight - padding.top - padding.bottom;

const parseTimestamp = (dateString: string) => Date.parse(`${dateString.slice(0, 10)}T00:00:00Z`);

type PlottedHistoryPoint = {
	minifierName: string;
	timestamp: number;
	value: number;
	raw: HistoryPoint;
};

type PlottedSeries = {
	name: string;
	points: PlottedHistoryPoint[];
	firstValue: number;
	lastValue: number;
};

const fullCorpusAvailable = computed(() => {
	const set = new Set<string>();
	for (const [name, points] of Object.entries(history.value)) {
		if (points.some(point => point.passed === totalArtifacts.value)) {
			set.add(name);
		}
	}
	return set;
});

const plottedSeries = computed<PlottedSeries[]>(() => {
	const result: PlottedSeries[] = [];
	for (const minifier of props.siteData.minifiers) {
		if (!visibleSet.value.has(minifier.name)) {
			continue;
		}
		const rawPoints = history.value[minifier.name] ?? [];
		const points: PlottedHistoryPoint[] = [];
		for (const rawPoint of rawPoints) {
			const value = getHistoryValue(rawPoint, mode.value, totalArtifacts.value);
			if (value === null || !Number.isFinite(value)) {
				continue;
			}
			points.push({
				minifierName: minifier.name,
				timestamp: parseTimestamp(rawPoint.date),
				value,
				raw: rawPoint,
			});
		}
		if (points.length > 0) {
			result.push({
				name: minifier.name,
				points,
				firstValue: points[0].value,
				lastValue: points.at(-1)!.value,
			});
		}
	}
	return result;
});

const allPlottedPoints = computed(() => plottedSeries.value.flatMap(series => series.points));

const xDomain = computed(() => {
	const points = allPlottedPoints.value;
	if (points.length === 0) {
		const now = Date.now();
		return {
			minimum: now - 86_400_000 * 30,
			maximum: now,
		};
	}
	const timestamps = points.map(point => point.timestamp);
	const minimum = Math.min(...timestamps);
	const maximum = Math.max(...timestamps);
	const span = Math.max(maximum - minimum, 86_400_000 * 7);
	return {
		minimum: minimum - span * 0.02,
		maximum: maximum + span * 0.03,
	};
});

const isLogY = computed(() => mode.value === 'time' && useLogTimeScale.value);

const yDomain = computed(() => {
	const points = allPlottedPoints.value;
	if (points.length === 0) {
		return {
			minimum: 0,
			maximum: 100,
		};
	}
	const values = points.map(point => point.value);
	const minimum = Math.min(...values);
	const maximum = Math.max(...values);

	if (isLogY.value) {
		const minLog = Math.log10(Math.max(minimum, 1));
		const maxLog = Math.log10(Math.max(maximum, 10));
		const span = Math.max(maxLog - minLog, 0.4);
		return {
			minimum: minLog - span * 0.08,
			maximum: maxLog + span * 0.1,
		};
	}

	const span = Math.max(maximum - minimum, maximum * 0.02 || 1);
	return {
		minimum: Math.max(0, minimum - span * 0.12),
		maximum: maximum + span * 0.12,
	};
});

const xScale = (timestamp: number) => {
	const { minimum, maximum } = xDomain.value;
	const ratio = (timestamp - minimum) / Math.max(maximum - minimum, 1);
	return padding.left + ratio * plotWidth;
};

const yScale = (value: number) => {
	const { minimum, maximum } = yDomain.value;
	const mapped = isLogY.value ? Math.log10(Math.max(value, 1)) : value;
	const ratio = (mapped - minimum) / Math.max(maximum - minimum, 1e-6);
	return padding.top + plotHeight - ratio * plotHeight;
};

type XTick = {
	timestamp: number;
	x: number;
	label: string;
};

const xTicks = computed<XTick[]>(() => {
	const { minimum, maximum } = xDomain.value;
	const count = 6;
	const ticks: XTick[] = [];
	for (let index = 0; index < count; index += 1) {
		const ratio = index / (count - 1);
		const timestamp = minimum + ratio * (maximum - minimum);
		const iso = new Date(timestamp).toISOString();
		ticks.push({
			timestamp,
			x: xScale(timestamp),
			label: formatMonthYear(iso),
		});
	}
	return ticks;
});

const formatYAxisValue = (value: number): string => {
	if (mode.value === 'ratio') {
		return `${value.toFixed(1)}%`;
	}
	if (mode.value === 'time') {
		return formatMilliseconds(value);
	}
	return formatBytes(value);
};

type YTick = {
	value: number;
	y: number;
	label: string;
};

const pickNiceStep = (rawStep: number) => {
	const magnitude = 10 ** Math.floor(Math.log10(Math.max(rawStep, 1e-6)));
	const normalized = rawStep / magnitude;
	if (normalized <= 1) {
		return magnitude;
	}
	if (normalized <= 2) {
		return 2 * magnitude;
	}
	if (normalized <= 5) {
		return 5 * magnitude;
	}
	return 10 * magnitude;
};

const yTicks = computed<YTick[]>(() => {
	if (isLogY.value) {
		const steps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10_000, 20_000, 50_000];
		const minValue = 10 ** yDomain.value.minimum;
		const maxValue = 10 ** yDomain.value.maximum;
		return steps
			.filter(value => value >= minValue * 1.02 && value <= maxValue * 0.98)
			.map(value => ({
				value,
				y: yScale(value),
				label: formatMilliseconds(value),
			}));
	}

	const { minimum, maximum } = yDomain.value;
	const step = pickNiceStep((maximum - minimum) / 5);
	const firstTick = Math.ceil(minimum / step) * step;
	const ticks: YTick[] = [];
	for (let value = firstTick; value <= maximum + step * 0.001; value += step) {
		ticks.push({
			value,
			y: yScale(value),
			label: formatYAxisValue(value),
		});
	}
	return ticks;
});

type EndLabel = {
	name: string;
	shortName: string;
	y: number;
	anchorY: number;
};

const endLabels = computed<EndLabel[]>(() => {
	const raw = plottedSeries.value.map((series) => {
		const lastPoint = series.points.at(-1)!;
		const anchorY = yScale(lastPoint.value);
		return {
			name: series.name,
			shortName: props.minifiersByName[series.name]?.shortName ?? series.name,
			y: anchorY,
			anchorY,
		};
	}).toSorted((a, b) => a.anchorY - b.anchorY);

	const minimumGap = 13;
	for (let index = 1; index < raw.length; index += 1) {
		if (raw[index].y - raw[index - 1].y < minimumGap) {
			raw[index].y = raw[index - 1].y + minimumGap;
		}
	}
	const maxAllowedY = padding.top + plotHeight - 4;
	if (raw.length > 0 && raw.at(-1)!.y > maxAllowedY) {
		raw.at(-1)!.y = maxAllowedY;
		for (let index = raw.length - 2; index >= 0; index -= 1) {
			if (raw[index + 1].y - raw[index].y < minimumGap) {
				raw[index].y = raw[index + 1].y - minimumGap;
			}
		}
	}
	return raw;
});

const buildSeriesPath = (points: PlottedHistoryPoint[]) => points
	.map((point, index) => {
		const x = xScale(point.timestamp).toFixed(1);
		const y = yScale(point.value).toFixed(1);
		return `${index === 0 ? 'M' : 'L'} ${x} ${y}`;
	})
	.join(' ');

const hoveredPoint = ref<PlottedHistoryPoint | null>(null);
const pinnedPoint = ref<PlottedHistoryPoint | null>(null);
const svgElement = ref<SVGSVGElement | null>(null);

watch([artifactIndex, mode, visibleMinifiers], () => {
	hoveredPoint.value = null;
	pinnedPoint.value = null;
});

const activePoint = computed(() => hoveredPoint.value ?? pinnedPoint.value);

const activeSeriesMeta = computed(() => {
	const current = activePoint.value;
	if (!current) {
		return null;
	}
	return plottedSeries.value.find(series => series.name === current.minifierName) ?? null;
});

const activeDeltaLabel = computed(() => {
	const current = activePoint.value;
	const series = activeSeriesMeta.value;
	if (!current || !series) {
		return null;
	}
	const delta = current.value - series.firstValue;
	const percentDelta = series.firstValue > 0 ? (delta / series.firstValue) * 100 : 0;
	const sign = delta > 0 ? '+' : '';
	const isImproved = delta < -1e-6;
	const isRegressed = delta > 1e-6;

	let formattedDelta: string;
	if (mode.value === 'ratio') {
		formattedDelta = `${sign}${delta.toFixed(2)} pp`;
	} else if (mode.value === 'time') {
		const prefix = delta < 0 ? '-' : sign;
		formattedDelta = `${prefix}${formatMilliseconds(Math.abs(delta))}`;
	} else {
		const prefix = delta < 0 ? '-' : sign;
		formattedDelta = `${prefix}${formatBytes(Math.abs(delta))}`;
	}

	return {
		text: `${formattedDelta} (${sign}${percentDelta.toFixed(2)}%)`,
		isImproved,
		isRegressed,
	};
});

const handlePointerMove = (event: MouseEvent) => {
	const element = svgElement.value;
	if (!element || allPlottedPoints.value.length === 0) {
		return;
	}
	const rect = element.getBoundingClientRect();
	const pointerX = ((event.clientX - rect.left) / rect.width) * chartWidth;
	const pointerY = ((event.clientY - rect.top) / rect.height) * chartHeight;

	if (
		pointerX < padding.left - 12
		|| pointerX > padding.left + plotWidth + 12
		|| pointerY < padding.top - 12
		|| pointerY > padding.top + plotHeight + 12
	) {
		hoveredPoint.value = null;
		return;
	}

	let closest: PlottedHistoryPoint | null = null;
	let closestDistance = Number.POSITIVE_INFINITY;

	for (const point of allPlottedPoints.value) {
		const dx = xScale(point.timestamp) - pointerX;
		const dy = yScale(point.value) - pointerY;
		const distance = (dx * dx) + (dy * dy * 1.4);
		if (distance < closestDistance) {
			closestDistance = distance;
			closest = point;
		}
	}

	hoveredPoint.value = closestDistance < 70 * 70 ? closest : null;
};

const handleSvgClick = () => {
	if (hoveredPoint.value) {
		const isSame = pinnedPoint.value
			&& pinnedPoint.value.minifierName === hoveredPoint.value.minifierName
			&& pinnedPoint.value.raw.commit === hoveredPoint.value.raw.commit;
		pinnedPoint.value = isSame ? null : hoveredPoint.value;
	} else {
		pinnedPoint.value = null;
	}
};

const toggleSeries = (name: string) => {
	const next = new Set(visibleMinifiers.value);
	if (next.has(name)) {
		if (next.size <= 1) {
			return;
		}
		next.delete(name);
	} else {
		next.add(name);
		if (mode.value !== 'ratio' && !fullCorpusAvailable.value.has(name)) {
			mode.value = 'ratio';
		}
	}
	visibleMinifiers.value = props.siteData.minifiers
		.map(minifier => minifier.name)
		.filter(item => next.has(item));
};

const applySeriesPreset = (preset: 'core' | 'full' | 'all') => {
	if (preset === 'core') {
		visibleMinifiers.value = props.siteData.minifiers
			.map(minifier => minifier.name)
			.filter(name => defaultCoreNames.has(name));
	} else if (preset === 'full') {
		visibleMinifiers.value = props.siteData.minifiers
			.map(minifier => minifier.name)
			.filter(name => fullCorpusAvailable.value.has(name));
	} else {
		visibleMinifiers.value = props.siteData.minifiers.map(minifier => minifier.name);
		mode.value = 'ratio';
	}
};

const tooltipStyle = computed(() => {
	const current = activePoint.value;
	if (!current) {
		return {};
	}
	const pointX = xScale(current.timestamp);
	const pointY = yScale(current.value);
	const percentX = (pointX / chartWidth) * 100;
	const percentY = (pointY / chartHeight) * 100;
	const alignRight = percentX > 60;
	const alignBottom = percentY > 58;

	return {
		left: alignRight ? 'auto' : `calc(${percentX.toFixed(1)}% + 14px)`,
		right: alignRight ? `calc(${(100 - percentX).toFixed(1)}% + 14px)` : 'auto',
		top: alignBottom ? 'auto' : `calc(${percentY.toFixed(1)}% - 10px)`,
		bottom: alignBottom ? `calc(${(100 - percentY).toFixed(1)}% + 10px)` : 'auto',
	};
});

type ReleaseHighlight = {
	name: string;
	shortName: string;
	firstVersion: string;
	lastVersion: string;
	uniqueVersions: number;
	gzipDeltaBytes: number | null;
	gzipDeltaPercent: number | null;
	note?: string;
};

const releaseHighlights = computed<ReleaseHighlight[]>(() => {
	const highlightCandidates = ['oxc-minify', '@swc/core', '@tdewolff/minify', 'esbuild', 'bun'];
	const highlights: ReleaseHighlight[] = [];

	for (const name of highlightCandidates) {
		const series = history.value[name];
		if (!series || series.length < 2) {
			continue;
		}
		const uniqueVersions = new Set(series.map(point => point.version)).size;
		const fullSeries = series.filter(point => point.passed === totalArtifacts.value);
		const first = series[0];
		const last = series.at(-1)!;
		let gzipDeltaBytes: number | null = null;
		let gzipDeltaPercent: number | null = null;
		let note: string | undefined;

		if (fullSeries.length >= 2) {
			const firstFull = fullSeries[0];
			const lastFull = fullSeries.at(-1)!;
			gzipDeltaBytes = lastFull.minzippedBytes - firstFull.minzippedBytes;
			gzipDeltaPercent = firstFull.minzippedBytes > 0
				? (gzipDeltaBytes / firstFull.minzippedBytes) * 100
				: 0;
			if (first.passed < totalArtifacts.value && last.passed === totalArtifacts.value) {
				note = `Reached ${totalArtifacts.value}/${totalArtifacts.value} at v${firstFull.version}`;
			}
		}

		highlights.push({
			name,
			shortName: props.minifiersByName[name]?.shortName ?? name,
			firstVersion: first.version,
			lastVersion: last.version,
			uniqueVersions,
			gzipDeltaBytes,
			gzipDeltaPercent,
			note,
		});
	}

	return highlights;
});

const formatMetricDetail = (point: PlottedHistoryPoint): string => {
	if (mode.value === 'ratio') {
		return `${point.value.toFixed(2)}% of original gzip`;
	}
	if (mode.value === 'time') {
		return formatMilliseconds(point.value);
	}
	return `${formatBytes(point.value)} (${formatExactBytes(point.value)})`;
};

const isModeMetric = (value: HistoryMode): value is SizeMetric => (
	value === 'minzipped' || value === 'minified' || value === 'brotli' || value === 'zstd'
);

const getColor = (name: string) => props.getMinifierColor(props.minifiersByName[name]);

const getSeriesOpacity = (seriesName: string) => {
	if (activePoint.value && activePoint.value.minifierName !== seriesName) {
		return 0.28;
	}
	if (!activePoint.value && props.selectedMinifier && props.selectedMinifier !== seriesName) {
		return 0.28;
	}
	return 1;
};

const getSeriesWidth = (seriesName: string) => (
	activePoint.value?.minifierName === seriesName || props.selectedMinifier === seriesName
		? 2.5
		: 1.8
);

const repoCommitBase = 'https://github.com/privatenumber/minification-benchmarks/commit/';

const getHighlightDeltaClass = (deltaBytes: number) => {
	if (deltaBytes < 0) {
		return 'text-[var(--winner-ink)]';
	}
	if (deltaBytes > 0) {
		return 'text-[var(--timeout-ink)]';
	}
	return 'text-[var(--ink-muted)]';
};

const formatHighlightDelta = (deltaBytes: number, deltaPercent: number) => {
	const byteSign = deltaBytes < 0 ? '-' : '+';
	const percentSign = deltaPercent > 0 ? '+' : '';
	return `${byteSign}${formatBytes(Math.abs(deltaBytes))} (${percentSign}${deltaPercent.toFixed(2)}%)`;
};
</script>

<template>
	<section
		class="editorial-card overflow-hidden"
		aria-label="Historical Version Progression"
	>
		<!-- Header -->
		<div class="border-b border-[var(--border)] px-4 py-4 sm:px-5">
			<div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
				<div>
					<div class="flex flex-wrap items-center gap-2">
						<h2 class="text-base font-semibold">
							Historical Version Progression
						</h2>
						<span
							class="rounded-md bg-[var(--surface-subtle)] px-2 py-0.5
								font-mono text-xs text-[var(--ink-secondary)] tabular-nums"
						>
							{{ siteData.historyMeta.firstDate }} to {{ siteData.historyMeta.lastDate }}
						</span>
					</div>
					<p class="mt-1 text-xs text-[var(--ink-secondary)]">
						<template v-if="siteData.historyMeta.isShallow">
							Built from a shallow checkout (1 snapshot).
							Build from a full clone to mine all historical releases.
						</template>
						<template v-else>
							{{ allPlottedPoints.length }} points shown from
							{{ siteData.historyMeta.commitsAnalyzed }} benchmark commits.
						</template>
						Byte totals can also change when an artifact version changes.
					</p>
					<label class="mt-3 flex items-center gap-2 text-xs">
						History for
						<select
							v-model="artifactIndex"
							class="rounded border border-[var(--border)] bg-[var(--surface)]
								px-2 py-1.5 font-medium"
						>
							<option :value="null">
								Fixed CJS baseline ({{ siteData.historyMeta.baselineArtifacts.length }})
							</option>
							<option
								v-for="(artifact, index) in siteData.artifacts"
								:key="artifact.name"
								:value="index"
							>
								{{ artifact.name }} ({{ artifact.format.toUpperCase() }})
							</option>
						</select>
					</label>
				</div>

				<div class="flex flex-wrap items-center gap-2">
					<div class="seg-group">
						<button
							v-for="option in modeOptions"
							:key="option.value"
							type="button"
							class="seg-btn"
							:class="mode === option.value ? 'seg-btn-active' : ''"
							@click="mode = option.value"
						>
							{{ option.label }}
						</button>
					</div>
					<button
						v-if="mode === 'time'"
						type="button"
						class="chip-btn font-mono"
						@click="useLogTimeScale = !useLogTimeScale"
					>
						Scale: {{ useLogTimeScale ? 'Log' : 'Linear' }}
					</button>
				</div>
			</div>

			<!-- Minifier series toggles -->
			<div class="mt-3 flex flex-wrap items-center justify-between gap-2">
				<div class="flex flex-wrap gap-1.5">
					<button
						v-for="minifier in siteData.minifiers"
						:key="minifier.name"
						type="button"
						:aria-pressed="visibleSet.has(minifier.name)"
						class="pill-toggle text-[11px]"
						:class="visibleSet.has(minifier.name)
							? 'pill-toggle-active'
							: 'pill-toggle-inactive'"
						@click="toggleSeries(minifier.name)"
					>
						<span
							class="h-2 w-2 shrink-0 rounded-full"
							:style="{ backgroundColor: getMinifierColor(minifier) }"
						/>
						<span>{{ minifier.shortName }}</span>
						<span
							v-if="!fullCorpusAvailable.has(minifier.name)"
							class="font-mono text-[9px] text-[var(--ink-muted)]"
						>
							partial
						</span>
					</button>
				</div>
				<div class="flex shrink-0 items-center gap-1.5">
					<button
						type="button"
						class="btn-mini"
						@click="applySeriesPreset('core')"
					>
						Core 6
					</button>
					<button
						type="button"
						class="btn-mini"
						@click="applySeriesPreset('full')"
					>
						All {{ totalArtifacts }}/{{ totalArtifacts }}
					</button>
					<button
						type="button"
						class="btn-mini"
						@click="applySeriesPreset('all')"
					>
						All (% Ratio)
					</button>
				</div>
			</div>
		</div>

		<!-- Chart Body -->
		<div class="relative px-3 py-3 sm:px-5 sm:py-4">
			<div
				v-if="plottedSeries.length === 0"
				class="flex h-64 items-center justify-center text-center text-sm text-[var(--ink-muted)]"
			>
				<span role="status">
					{{ historyStatus || 'No history for this selection.' }}
					<template v-if="!historyStatus && artifactIndex === null && mode !== 'ratio'">
						Switch to "Gzip % of Original" to compare tools with partial results.
					</template>
				</span>
			</div>

			<div
				v-else
				class="relative"
			>
				<svg
					ref="svgElement"
					:viewBox="`0 0 ${chartWidth} ${chartHeight}`"
					class="block h-auto w-full cursor-crosshair select-none"
					role="img"
					aria-label="Historical minifier release progression line chart"
					@mousemove="handlePointerMove"
					@mouseleave="hoveredPoint = null"
					@click="handleSvgClick"
				>
					<!-- Horizontal gridlines & Y ticks -->
					<g
						v-for="tick in yTicks"
						:key="`hy-${tick.value}`"
					>
						<line
							:x1="padding.left"
							:x2="padding.left + plotWidth"
							:y1="tick.y"
							:y2="tick.y"
							stroke="var(--grid)"
							stroke-width="1"
						/>
						<text
							:x="padding.left - 10"
							:y="tick.y + 4"
							text-anchor="end"
							fill="var(--ink-muted)"
							class="font-mono text-[10.5px]"
						>
							{{ tick.label }}
						</text>
					</g>

					<!-- Vertical date gridlines & X ticks -->
					<g
						v-for="tick in xTicks"
						:key="`hx-${tick.timestamp}`"
					>
						<line
							:x1="tick.x"
							:x2="tick.x"
							:y1="padding.top"
							:y2="padding.top + plotHeight"
							stroke="var(--grid)"
							stroke-width="1"
						/>
						<text
							:x="tick.x"
							:y="padding.top + plotHeight + 20"
							text-anchor="middle"
							fill="var(--ink-muted)"
							class="font-mono text-[10.5px]"
						>
							{{ tick.label }}
						</text>
					</g>

					<!-- Active vertical hairline -->
					<line
						v-if="activePoint"
						:x1="xScale(activePoint.timestamp)"
						:x2="xScale(activePoint.timestamp)"
						:y1="padding.top"
						:y2="padding.top + plotHeight"
						stroke="var(--ink-muted)"
						stroke-width="1"
						stroke-dasharray="3 3"
						opacity="0.6"
					/>

					<!-- Series polylines -->
					<g
						v-for="series in plottedSeries"
						:key="series.name"
						:opacity="getSeriesOpacity(series.name)"
						class="transition-opacity"
					>
						<path
							:d="buildSeriesPath(series.points)"
							fill="none"
							:stroke="getColor(series.name)"
							:stroke-width="getSeriesWidth(series.name)"
							:stroke-dasharray="minifiersByName[series.name]?.dashed ? '5 3' : undefined"
							stroke-linejoin="round"
							stroke-linecap="round"
						/>

						<circle
							:cx="xScale(series.points[0].timestamp)"
							:cy="yScale(series.points[0].value)"
							r="2.75"
							:fill="getColor(series.name)"
						/>
						<circle
							:cx="xScale(series.points[series.points.length - 1].timestamp)"
							:cy="yScale(series.points[series.points.length - 1].value)"
							r="3.5"
							:fill="getColor(series.name)"
							stroke="var(--surface)"
							stroke-width="1.25"
						/>
					</g>

					<!-- Direct right-margin series labels -->
					<g class="pointer-events-none">
						<text
							v-for="label in endLabels"
							:key="`end-${label.name}`"
							:x="padding.left + plotWidth + 8"
							:y="label.y + 3.5"
							text-anchor="start"
							:fill="getColor(label.name)"
							:opacity="getSeriesOpacity(label.name)"
							class="font-mono text-[10px] font-medium transition-opacity"
						>
							{{ label.shortName }}
						</text>
					</g>

					<!-- Active release point marker -->
					<g v-if="activePoint">
						<circle
							:cx="xScale(activePoint.timestamp)"
							:cy="yScale(activePoint.value)"
							r="8"
							:fill="getColor(activePoint.minifierName)"
							opacity="0.2"
						/>
						<circle
							:cx="xScale(activePoint.timestamp)"
							:cy="yScale(activePoint.value)"
							r="4.5"
							:fill="getColor(activePoint.minifierName)"
							stroke="var(--surface)"
							stroke-width="1.75"
						/>
					</g>
				</svg>

				<!-- Release Tooltip -->
				<div
					v-if="activePoint"
					:style="tooltipStyle"
					class="tooltip-card"
					:class="pinnedPoint && !hoveredPoint ? 'pointer-events-auto' : 'pointer-events-none'"
				>
					<div class="flex items-start justify-between gap-2">
						<div>
							<div class="flex items-center gap-1.5">
								<span
									class="h-2.5 w-2.5 shrink-0 rounded-full"
									:style="{ backgroundColor: getColor(activePoint.minifierName) }"
								/>
								<span class="font-semibold">
									{{ minifiersByName[activePoint.minifierName]?.shortName
										?? activePoint.minifierName }}
								</span>
							</div>
							<div class="mt-0.5 font-mono text-[11px] text-[var(--ink-secondary)]">
								v{{ activePoint.raw.version }}
								<template v-if="artifactIndex !== null && activePoint.raw.artifactVersion">
									· {{ siteData.artifacts[artifactIndex].name }}
									v{{ activePoint.raw.artifactVersion }}
								</template>
							</div>
						</div>
						<span class="font-mono text-[10px] text-[var(--ink-muted)] tabular-nums">
							{{ formatShortDate(activePoint.raw.date) }}
						</span>
					</div>

					<dl
						class="mt-2 space-y-1 border-t border-[var(--border)] pt-2
							font-mono text-[11px] tabular-nums"
					>
						<div class="flex justify-between gap-2">
							<dt class="text-[var(--ink-muted)]">
								Value
							</dt>
							<dd class="text-right">
								{{ formatMetricDetail(activePoint) }}
							</dd>
						</div>
						<div
							v-if="activeDeltaLabel"
							class="flex justify-between gap-2"
						>
							<dt class="text-[var(--ink-muted)]">
								Since first
							</dt>
							<dd
								:class="activeDeltaLabel.isImproved
									? 'text-[var(--winner-ink)]'
									: (activeDeltaLabel.isRegressed
										? 'text-[var(--error-ink)]'
										: 'text-[var(--ink-secondary)]')"
							>
								{{ activeDeltaLabel.text }}
							</dd>
						</div>
						<div
							v-if="isModeMetric(mode)"
							class="flex justify-between gap-2"
						>
							<dt class="text-[var(--ink-muted)]">
								Minification time
							</dt>
							<dd class="text-[var(--ink-secondary)]">
								{{ formatMilliseconds(activePoint.raw.time) }}
							</dd>
						</div>
						<div class="flex justify-between gap-2">
							<dt class="text-[var(--ink-muted)]">
								Passed
							</dt>
							<dd class="text-[var(--ink-secondary)]">
								{{ activePoint.raw.passed }}/{{ totalArtifacts }}
								<template v-if="activePoint.raw.node">
									· {{ activePoint.raw.node }}
								</template>
							</dd>
						</div>
						<div class="flex justify-between gap-2">
							<dt class="text-[var(--ink-muted)]">
								Commit
							</dt>
							<dd>
								<a
									:href="`${repoCommitBase}${activePoint.raw.commit}`"
									target="_blank"
									rel="noopener noreferrer"
									class="link-subtle text-[var(--ink)]"
								>
									{{ activePoint.raw.commit }}
								</a>
							</dd>
						</div>
					</dl>
				</div>
			</div>

			<!-- Computed Release Highlights -->
			<div
				v-if="releaseHighlights.length > 0 && !siteData.historyMeta.isShallow"
				class="mt-3 grid gap-2 border-t border-[var(--border)] pt-3 sm:grid-cols-2 lg:grid-cols-5"
			>
				<div
					v-for="item in releaseHighlights"
					:key="item.name"
					class="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)]
						px-3 py-2 text-xs"
				>
					<div class="flex items-center justify-between gap-1">
						<div class="flex items-center gap-1.5">
							<span
								class="h-2 w-2 rounded-full"
								:style="{ backgroundColor: getColor(item.name) }"
							/>
							<span class="font-medium">{{ item.shortName }}</span>
						</div>
						<span class="font-mono text-[10px] text-[var(--ink-muted)] tabular-nums">
							{{ item.uniqueVersions }} rel.
						</span>
					</div>
					<div class="mt-1 font-mono text-[11px] text-[var(--ink-secondary)] tabular-nums">
						v{{ item.firstVersion }} -> v{{ item.lastVersion }}
					</div>
					<div
						v-if="item.gzipDeltaBytes !== null && item.gzipDeltaPercent !== null"
						class="mt-0.5 font-mono text-[11px] tabular-nums"
						:class="getHighlightDeltaClass(item.gzipDeltaBytes)"
					>
						{{ formatHighlightDelta(item.gzipDeltaBytes, item.gzipDeltaPercent) }}
					</div>
					<div
						v-if="item.note"
						class="mt-0.5 text-[10px] text-[var(--ink-muted)]"
					>
						{{ item.note }}
					</div>
				</div>
			</div>
		</div>
	</section>
</template>
