<script setup lang="ts">
import { computed, ref } from 'vue';
import type {
	ColorResolver,
	MinifierMetadata,
	SiteArtifact,
	SizeMetric,
} from '../types.ts';
import {
	getOriginalMetricBytes,
	metricLabels,
	type EvaluationResult,
	type ScatterPoint,
} from '../utils/scoring.ts';
import {
	formatBytes,
	formatExactBytes,
	formatMilliseconds,
	formatPercentOverhead,
	formatScore,
	formatSpeedRatio,
} from '../utils/format.ts';

const props = defineProps<{
	evaluation: EvaluationResult;
	artifacts: SiteArtifact[];
	metric: SizeMetric;
	speedWeight: number;
	scope: string;
	minifiersByName: Record<string, MinifierMetadata>;
	selectedMinifier: string | null;
	getMinifierColor: ColorResolver;
}>();

const emit = defineEmits<{
	'update:scope': [value: string];
	selectMinifier: [name: string | null];
}>();

const showIsoScoreLine = ref(true);
const zoomFrontier = ref(false);
const hoveredName = ref<string | null>(null);

const chartWidth = 860;
const chartHeight = 450;
const padding = {
	top: 28,
	right: 34,
	bottom: 54,
	left: 66,
};
const plotWidth = chartWidth - padding.left - padding.right;
const plotHeight = chartHeight - padding.top - padding.bottom;

const scatterData = computed(() => (
	props.evaluation.artifactsByName[props.scope]?.scatter ?? props.evaluation.corpus
));

const selectedArtifact = computed(() => (
	props.scope === 'corpus'
		? null
		: (props.artifacts.find(artifact => artifact.name === props.scope) ?? null)
));

const rawMaxPercent = computed(() => {
	const { points } = scatterData.value;
	if (points.length === 0) {
		return 10;
	}
	return Math.max(...points.map(point => point.pctAboveSmallest));
});

const canZoomFrontier = computed(() => rawMaxPercent.value > 12);

const yDomainMax = computed(() => {
	if (zoomFrontier.value && canZoomFrontier.value) {
		return 10;
	}
	const raw = rawMaxPercent.value;
	if (raw <= 1) {
		return 1.5;
	}
	if (raw <= 5) {
		return Math.ceil(raw + 0.5);
	}
	if (raw <= 12) {
		return Math.ceil((raw + 1) / 2) * 2;
	}
	return Math.ceil((raw * 1.12) / 5) * 5;
});

const xDomain = computed(() => {
	const { points } = scatterData.value;
	if (points.length === 0) {
		return {
			minimumLog: Math.log2(1),
			maximumLog: Math.log2(1000),
		};
	}
	const times = points.map(point => Math.max(point.time, 0.1));
	const minimumTime = Math.min(...times);
	const maximumTime = Math.max(...times);
	const minLog = Math.log2(minimumTime);
	const maxLog = Math.log2(maximumTime);
	const span = Math.max(maxLog - minLog, 1.5);
	return {
		minimumLog: minLog - span * 0.12,
		maximumLog: maxLog + span * 0.18,
	};
});

const xScale = (time: number) => {
	const safeTime = Math.max(time, 0.1);
	const { minimumLog, maximumLog } = xDomain.value;
	const ratio = (Math.log2(safeTime) - minimumLog) / Math.max(maximumLog - minimumLog, 0.001);
	return padding.left + ratio * plotWidth;
};

const yScale = (percent: number) => {
	const ratio = percent / Math.max(yDomainMax.value, 0.001);
	return padding.top + plotHeight - ratio * plotHeight;
};

const candidateTimeTicks = [
	0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10_000, 20_000, 50_000,
];

const xTicks = computed(() => {
	const { minimumLog, maximumLog } = xDomain.value;
	const minimumTime = 2 ** minimumLog;
	const maximumTime = 2 ** maximumLog;
	const ticks = candidateTimeTicks
		.filter(tick => tick >= minimumTime * 1.02 && tick <= maximumTime * 0.98)
		.map(value => ({
			value,
			x: xScale(value),
			label: formatMilliseconds(value),
		}));

	const filtered: typeof ticks = [];
	for (const tick of ticks) {
		const previous = filtered.at(-1);
		if (!previous || tick.x - previous.x >= 56) {
			filtered.push(tick);
		}
	}
	return filtered;
});

type YTick = {
	value: number;
	y: number;
	label: string;
};

const yTicks = computed<YTick[]>(() => {
	const maxValue = yDomainMax.value;
	const rawStep = maxValue / 5;
	const niceSteps = [0.25, 0.5, 1, 2, 5, 10, 20, 25, 50];
	const step = niceSteps.find(candidate => candidate >= rawStep) ?? Math.ceil(rawStep / 10) * 10;
	const ticks: YTick[] = [];
	for (let value = 0; value <= maxValue + 1e-6; value += step) {
		const rounded = Math.round(value * 100) / 100;
		ticks.push({
			value: rounded,
			y: yScale(rounded),
			label: rounded === 0 ? '0%' : `+${rounded}%`,
		});
	}
	return ticks;
});

const visiblePoints = computed(() => (
	scatterData.value.points.filter(point => point.pctAboveSmallest <= yDomainMax.value + 1e-6)
));

const clippedAboveCount = computed(() => (
	scatterData.value.points.length - visiblePoints.value.length
));

const frontierPath = computed(() => {
	const { frontier } = scatterData.value;
	if (frontier.length < 2) {
		return '';
	}
	return frontier
		.map((point, index) => {
			const x = xScale(point.time).toFixed(1);
			const y = yScale(point.pctAboveSmallest).toFixed(1);
			return `${index === 0 ? 'M' : 'L'} ${x} ${y}`;
		})
		.join(' ');
});

/**
 * Iso-score line through the active #1 winner:
 *   y(t) = winner.pctAboveSmallest - k * log2(t / winner.time)
 * Because X is log2(time) and Y is % above smallest, constant score is a straight line of slope -k.
 */
const isoScoreLine = computed(() => {
	if (!showIsoScoreLine.value || scatterData.value.points.length < 2) {
		return null;
	}
	const winner = scatterData.value.points[0];
	if (!winner) {
		return null;
	}
	const { minimumLog, maximumLog } = xDomain.value;
	const startTime = 2 ** minimumLog;
	const endTime = 2 ** maximumLog;
	const startLogRatio = Math.log2(startTime / winner.time);
	const endLogRatio = Math.log2(endTime / winner.time);
	const startPercent = winner.pctAboveSmallest - props.speedWeight * startLogRatio;
	const endPercent = winner.pctAboveSmallest - props.speedWeight * endLogRatio;
	return {
		x1: padding.left,
		y1: yScale(startPercent),
		x2: padding.left + plotWidth,
		y2: yScale(endPercent),
	};
});

type PlacedLabel = {
	name: string;
	shortName: string;
	x: number;
	y: number;
	anchor: 'start' | 'middle' | 'end';
	pareto: boolean;
};

type LabelBox = {
	left: number;
	right: number;
	top: number;
	bottom: number;
};

type LabelOffset = {
	dx: number;
	dy: number;
	anchor: 'start' | 'middle' | 'end';
};

const labelCandidates: LabelOffset[] = [
	{
		dx: 10,
		dy: -8,
		anchor: 'start',
	},
	{
		dx: 10,
		dy: 14,
		anchor: 'start',
	},
	{
		dx: -10,
		dy: -8,
		anchor: 'end',
	},
	{
		dx: -10,
		dy: 16,
		anchor: 'end',
	},
	{
		dx: -10,
		dy: -22,
		anchor: 'end',
	},
	{
		dx: 10,
		dy: -22,
		anchor: 'start',
	},
	{
		dx: -10,
		dy: 28,
		anchor: 'end',
	},
	{
		dx: 10,
		dy: 28,
		anchor: 'start',
	},
	{
		dx: 0,
		dy: -14,
		anchor: 'middle',
	},
	{
		dx: 0,
		dy: 22,
		anchor: 'middle',
	},
];

const boxesOverlap = (a: LabelBox, b: LabelBox) => !(
	a.right < b.left || a.left > b.right || a.bottom < b.top || a.top > b.bottom
);

const buildLabelBox = (
	x: number,
	y: number,
	width: number,
	height: number,
	anchor: 'start' | 'middle' | 'end',
): LabelBox => {
	if (anchor === 'start') {
		return {
			left: x,
			right: x + width,
			top: y - height,
			bottom: y + 2,
		};
	}
	if (anchor === 'end') {
		return {
			left: x - width,
			right: x,
			top: y - height,
			bottom: y + 2,
		};
	}
	return {
		left: x - width / 2,
		right: x + width / 2,
		top: y - height,
		bottom: y + 2,
	};
};

const placedLabels = computed<PlacedLabel[]>(() => {
	// Seed occupied boxes with plotted point circles so labels do not cover neighbor dots
	const placed: LabelBox[] = visiblePoints.value.map((point) => {
		const pointX = xScale(point.time);
		const pointY = yScale(point.pctAboveSmallest);
		return {
			left: pointX - 7,
			right: pointX + 7,
			top: pointY - 7,
			bottom: pointY + 7,
		};
	});
	const labels: PlacedLabel[] = [];

	const ordered = visiblePoints.value.toSorted((a, b) => (
		Number(b.isWinner) - Number(a.isWinner)
		|| Number(b.pareto) - Number(a.pareto)
		|| a.rank - b.rank
	));

	for (const point of ordered) {
		const meta = props.minifiersByName[point.name];
		const shortName = meta?.shortName ?? point.name;
		const pointX = xScale(point.time);
		const pointY = yScale(point.pctAboveSmallest);
		const approxWidth = shortName.length * 6.5 + 10;
		const labelHeight = 14;

		let chosen = labelCandidates[0];
		let chosenBox: LabelBox | null = null;

		for (const candidate of labelCandidates) {
			const x = pointX + candidate.dx;
			const y = pointY + candidate.dy;
			const box = buildLabelBox(x, y, approxWidth, labelHeight, candidate.anchor);

			const outOfBounds = box.left < padding.left + 2
				|| box.right > padding.left + plotWidth - 2
				|| box.top < padding.top + 2
				|| box.bottom > padding.top + plotHeight - 2;
			if (outOfBounds) {
				continue;
			}

			if (!placed.some(existing => boxesOverlap(box, existing))) {
				chosen = candidate;
				chosenBox = box;
				break;
			}
		}

		// If every candidate overlapped, pick an in-bounds candidate (e.g. left-aligned on right edge)
		if (!chosenBox) {
			for (const candidate of labelCandidates) {
				const x = pointX + candidate.dx;
				const y = pointY + candidate.dy;
				const box = buildLabelBox(x, y, approxWidth, labelHeight, candidate.anchor);
				if (box.left >= padding.left + 2 && box.right <= padding.left + plotWidth - 2) {
					chosen = candidate;
					chosenBox = box;
					break;
				}
			}
		}

		const finalX = pointX + chosen.dx;
		const finalY = pointY + chosen.dy;
		placed.push(
			chosenBox ?? buildLabelBox(finalX, finalY, approxWidth, labelHeight, chosen.anchor),
		);

		labels.push({
			name: point.name,
			shortName,
			x: finalX,
			y: finalY,
			anchor: chosen.anchor,
			pareto: point.pareto,
		});
	}

	return labels;
});

const activePoint = computed<ScatterPoint | null>(() => {
	const targetName = hoveredName.value ?? props.selectedMinifier;
	if (!targetName) {
		return null;
	}
	return scatterData.value.points.find(point => point.name === targetName) ?? null;
});

const tooltipPositionStyle = computed(() => {
	const point = activePoint.value;
	if (!point) {
		return {};
	}
	const pointX = xScale(point.time);
	const pointY = yScale(Math.min(point.pctAboveSmallest, yDomainMax.value));
	const percentX = (pointX / chartWidth) * 100;
	const percentY = (pointY / chartHeight) * 100;
	const alignRight = percentX > 62;
	const alignBottom = percentY > 60;

	return {
		left: alignRight ? 'auto' : `calc(${percentX.toFixed(1)}% + 14px)`,
		right: alignRight ? `calc(${(100 - percentX).toFixed(1)}% + 14px)` : 'auto',
		top: alignBottom ? 'auto' : `calc(${percentY.toFixed(1)}% - 12px)`,
		bottom: alignBottom ? `calc(${(100 - percentY).toFixed(1)}% + 12px)` : 'auto',
	};
});

const isDimmed = (name: string) => {
	const focus = hoveredName.value ?? props.selectedMinifier;
	return Boolean(focus && focus !== name);
};

const handlePointClick = (name: string) => {
	emit('selectMinifier', props.selectedMinifier === name ? null : name);
};

const originalArtifactSize = computed(() => {
	if (!selectedArtifact.value) {
		return null;
	}
	return getOriginalMetricBytes(selectedArtifact.value, props.metric) ?? null;
});

const getColor = (name: string) => props.getMinifierColor(props.minifiersByName[name]);

const getPointAriaLabel = (point: ScatterPoint) => (
	`${point.name}: ${formatBytes(point.bytes)}, `
	+ `${formatPercentOverhead(point.pctAboveSmallest)}, `
	+ `${formatMilliseconds(point.time)}`
);
</script>

<template>
	<section
		class="editorial-card overflow-hidden"
		aria-label="Pareto Frontier Scatter Plot"
	>
		<!-- Header + Scope Switcher -->
		<div class="border-b border-[var(--border)] px-4 py-4 sm:px-5">
			<div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
				<div>
					<div class="flex flex-wrap items-center gap-2">
						<h2 class="text-base font-semibold">
							Pareto Frontier
						</h2>
						<span
							class="rounded-md bg-[var(--surface-subtle)] px-2 py-0.5
								font-mono text-xs text-[var(--ink-secondary)]"
						>
							{{ metricLabels[metric] }}
						</span>
					</div>
					<p class="mt-1 text-xs text-[var(--ink-secondary)]">
						<template v-if="scope === 'corpus'">
							Corpus Total across all {{ artifacts.length }} artifacts.
							Lower and further left is strictly better.
						</template>
						<template v-else-if="selectedArtifact">
							<a
								:href="selectedArtifact.npmUrl"
								target="_blank"
								rel="noopener noreferrer"
								class="link-subtle font-medium text-[var(--ink)]"
							>
								{{ selectedArtifact.name }} v{{ selectedArtifact.version }}
							</a>
							<span class="mx-1.5 text-[var(--ink-muted)]">/</span>
							<a
								:href="selectedArtifact.sourceUrl"
								target="_blank"
								rel="noopener noreferrer"
								class="font-mono text-[11px] hover:text-[var(--ink)] hover:underline"
							>
								{{ selectedArtifact.filePath }}
							</a>
							<span
								v-if="originalArtifactSize !== null"
								class="ml-2 font-mono text-[11px] text-[var(--ink-muted)] tabular-nums"
							>
								(Original: {{ formatBytes(originalArtifactSize) }})
							</span>
						</template>
					</p>
				</div>

				<div class="flex flex-wrap items-center gap-2">
					<button
						v-if="canZoomFrontier"
						type="button"
						class="chip-btn"
						:class="zoomFrontier ? 'chip-btn-active' : ''"
						@click="zoomFrontier = !zoomFrontier"
					>
						{{ zoomFrontier ? 'Zoomed <= 10%' : 'Zoom frontier (<= 10%)' }}
					</button>
					<button
						type="button"
						class="chip-btn"
						:class="showIsoScoreLine
							? 'border-[var(--border-strong)] bg-[var(--surface-subtle)]'
							: ''"
						@click="showIsoScoreLine = !showIsoScoreLine"
					>
						Iso-score line (k={{ speedWeight.toFixed(2) }})
					</button>
				</div>
			</div>

			<div class="mt-3 flex flex-wrap gap-1.5">
				<button
					type="button"
					class="chip-btn"
					:class="scope === 'corpus' ? 'chip-btn-active' : ''"
					@click="emit('update:scope', 'corpus')"
				>
					Corpus Total (all {{ artifacts.length }})
				</button>
				<button
					v-for="artifact in artifacts"
					:key="artifact.name"
					type="button"
					class="chip-btn tabular-nums"
					:class="scope === artifact.name ? 'chip-btn-active' : ''"
					@click="emit('update:scope', artifact.name)"
				>
					{{ artifact.name }}
					<span class="ml-1 font-mono text-[10px] opacity-70">
						{{ formatBytes(artifact.size) }}
					</span>
				</button>
			</div>
		</div>

		<!-- Chart Canvas -->
		<div class="relative px-3 py-3 sm:px-5 sm:py-4">
			<div
				v-if="scatterData.points.length === 0"
				class="flex h-72 flex-col items-center justify-center gap-2
					text-center text-sm text-[var(--ink-muted)]"
			>
				<p>No active minifier completed this scope.</p>
				<button
					v-if="scope === 'corpus'"
					type="button"
					class="btn-outline"
					@click="emit('update:scope', artifacts[0]?.name ?? 'corpus')"
				>
					Inspect individual artifact ({{ artifacts[0]?.name }})
				</button>
			</div>

			<div
				v-else
				class="relative"
			>
				<svg
					:viewBox="`0 0 ${chartWidth} ${chartHeight}`"
					class="block h-auto w-full select-none"
					role="img"
					:aria-label="`Pareto frontier scatter plot for ${scope}`"
					@mouseleave="hoveredName = null"
				>
					<defs>
						<clipPath id="pareto-plot-clip">
							<rect
								:x="padding.left"
								:y="padding.top"
								:width="plotWidth"
								:height="plotHeight"
							/>
						</clipPath>
					</defs>

					<!-- Horizontal gridlines & Y ticks -->
					<g
						v-for="tick in yTicks"
						:key="`y-${tick.value}`"
					>
						<line
							:x1="padding.left"
							:x2="padding.left + plotWidth"
							:y1="tick.y"
							:y2="tick.y"
							stroke="var(--grid)"
							:stroke-width="tick.value === 0 ? 1.25 : 1"
						/>
						<text
							:x="padding.left - 10"
							:y="tick.y + 4"
							text-anchor="end"
							fill="var(--ink-muted)"
							class="font-mono text-[11px]"
						>
							{{ tick.label }}
						</text>
					</g>

					<!-- Vertical log gridlines & X ticks -->
					<g
						v-for="tick in xTicks"
						:key="`x-${tick.value}`"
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
							class="font-mono text-[11px]"
						>
							{{ tick.label }}
						</text>
					</g>

					<!-- Axis labels -->
					<text
						:x="padding.left + plotWidth / 2"
						:y="chartHeight - 10"
						text-anchor="middle"
						fill="var(--ink-secondary)"
						class="text-[11px] font-medium"
					>
						Minification time (log scale, faster left)
					</text>
					<text
						:transform="`translate(16, ${padding.top + plotHeight / 2}) rotate(-90)`"
						text-anchor="middle"
						fill="var(--ink-secondary)"
						class="text-[11px] font-medium"
					>
						% above smallest (lower is smaller)
					</text>

					<!-- Clipped plot content -->
					<g clip-path="url(#pareto-plot-clip)">
						<!-- Iso-score tangent line through #1 winner -->
						<line
							v-if="isoScoreLine"
							:x1="isoScoreLine.x1"
							:y1="isoScoreLine.y1"
							:x2="isoScoreLine.x2"
							:y2="isoScoreLine.y2"
							stroke="var(--accent)"
							stroke-width="1.25"
							stroke-dasharray="2 4"
							opacity="0.7"
						/>

						<!-- Pareto frontier dashed polyline -->
						<path
							v-if="frontierPath"
							:d="frontierPath"
							fill="none"
							stroke="var(--ink)"
							stroke-width="1.75"
							stroke-dasharray="6 4"
							opacity="0.6"
						/>

						<!-- Active crosshair guides -->
						<g v-if="activePoint && activePoint.pctAboveSmallest <= yDomainMax + 1e-6">
							<line
								:x1="padding.left"
								:x2="xScale(activePoint.time)"
								:y1="yScale(activePoint.pctAboveSmallest)"
								:y2="yScale(activePoint.pctAboveSmallest)"
								stroke="var(--ink-muted)"
								stroke-width="1"
								stroke-dasharray="3 3"
								opacity="0.55"
							/>
							<line
								:x1="xScale(activePoint.time)"
								:x2="xScale(activePoint.time)"
								:y1="yScale(activePoint.pctAboveSmallest)"
								:y2="padding.top + plotHeight"
								stroke="var(--ink-muted)"
								stroke-width="1"
								stroke-dasharray="3 3"
								opacity="0.55"
							/>
						</g>
					</g>

					<!-- Non-overlapping point labels -->
					<g class="pointer-events-none">
						<text
							v-for="label in placedLabels"
							:key="`lbl-${label.name}`"
							:x="label.x"
							:y="label.y"
							:text-anchor="label.anchor"
							:fill="label.pareto ? 'var(--ink)' : 'var(--ink-secondary)'"
							:font-weight="label.pareto ? '600' : '400'"
							:opacity="isDimmed(label.name) ? 0.25 : 0.95"
							class="font-mono text-[10.5px] transition-opacity"
						>
							{{ label.shortName }}
						</text>
					</g>

					<!-- Data points -->
					<g
						v-for="point in visiblePoints"
						:key="point.name"
						tabindex="0"
						role="button"
						:aria-label="getPointAriaLabel(point)"
						class="cursor-pointer outline-none"
						:opacity="isDimmed(point.name) ? 0.28 : 1"
						@mouseenter="hoveredName = point.name"
						@focus="hoveredName = point.name"
						@blur="hoveredName = null"
						@click="handlePointClick(point.name)"
						@keydown.enter.prevent="handlePointClick(point.name)"
						@keydown.space.prevent="handlePointClick(point.name)"
					>
						<circle
							v-if="point.isWinner"
							:cx="xScale(point.time)"
							:cy="yScale(point.pctAboveSmallest)"
							r="12"
							:fill="getColor(point.name)"
							opacity="0.16"
						/>
						<circle
							v-if="point.pareto"
							:cx="xScale(point.time)"
							:cy="yScale(point.pctAboveSmallest)"
							r="8.5"
							fill="none"
							:stroke="getColor(point.name)"
							stroke-width="1.5"
							opacity="0.85"
						/>
						<circle
							:cx="xScale(point.time)"
							:cy="yScale(point.pctAboveSmallest)"
							:r="point.pareto ? 5.5 : 4.5"
							:fill="getColor(point.name)"
							stroke="var(--surface)"
							stroke-width="1.75"
						/>
						<circle
							:cx="xScale(point.time)"
							:cy="yScale(point.pctAboveSmallest)"
							r="14"
							fill="transparent"
						/>
					</g>
				</svg>

				<!-- Floating Tooltip -->
				<div
					v-if="activePoint"
					:style="tooltipPositionStyle"
					class="tooltip-card pointer-events-none"
				>
					<div class="flex items-start justify-between gap-2">
						<div class="min-w-0">
							<div class="flex items-center gap-1.5">
								<span
									class="h-2.5 w-2.5 shrink-0 rounded-full"
									:style="{ backgroundColor: getColor(activePoint.name) }"
								/>
								<span class="truncate font-semibold">
									{{ activePoint.name }}
								</span>
							</div>
							<div class="mt-0.5 font-mono text-[11px] text-[var(--ink-muted)]">
								v{{ activePoint.version }} · {{ minifiersByName[activePoint.name]?.language }}
							</div>
						</div>
						<span
							class="shrink-0 rounded bg-[var(--surface-subtle)] px-1.5 py-0.5
								font-mono text-[11px] font-semibold tabular-nums"
						>
							#{{ activePoint.rank }}
						</span>
					</div>

					<div class="mt-2 flex flex-wrap gap-1">
						<span
							v-if="activePoint.isWinner"
							class="badge-winner rounded px-1.5 py-0.5 font-mono text-[10px] font-medium"
						>
							#1 at k={{ speedWeight.toFixed(2) }}
						</span>
						<span
							v-if="activePoint.pareto"
							class="rounded border border-[var(--border)] bg-[var(--surface-subtle)]
								px-1.5 py-0.5 font-mono text-[10px]"
						>
							◆ Pareto frontier
						</span>
						<span
							v-if="activePoint.isSmallest"
							class="rounded border border-[var(--border)] bg-[var(--surface-subtle)]
								px-1.5 py-0.5 font-mono text-[10px] text-[var(--ink-secondary)]"
						>
							Smallest
						</span>
						<span
							v-if="activePoint.isFastest"
							class="rounded border border-[var(--border)] bg-[var(--surface-subtle)]
								px-1.5 py-0.5 font-mono text-[10px] text-[var(--ink-secondary)]"
						>
							Fastest
						</span>
					</div>

					<dl
						class="mt-2.5 space-y-1 border-t border-[var(--border)] pt-2
							font-mono text-[11px] tabular-nums"
					>
						<div class="flex justify-between gap-2">
							<dt class="text-[var(--ink-muted)]">
								Output size
							</dt>
							<dd class="text-right">
								{{ formatBytes(activePoint.bytes) }}
								<span class="block text-[10px] text-[var(--ink-muted)]">
									{{ formatExactBytes(activePoint.bytes) }}
								</span>
							</dd>
						</div>
						<div class="flex justify-between gap-2">
							<dt class="text-[var(--ink-muted)]">
								Size overhead
							</dt>
							<dd>
								{{ formatPercentOverhead(activePoint.pctAboveSmallest) }}
							</dd>
						</div>
						<div class="flex justify-between gap-2">
							<dt class="text-[var(--ink-muted)]">
								Time
							</dt>
							<dd>
								{{ formatMilliseconds(activePoint.time) }}
								<span
									v-if="typeof activePoint.iqrTime === 'number'"
									class="text-[var(--ink-muted)]"
								>
									(IQR {{ formatMilliseconds(activePoint.iqrTime) }})
								</span>
							</dd>
						</div>
						<div class="flex justify-between gap-2">
							<dt class="text-[var(--ink-muted)]">
								Speed ratio
							</dt>
							<dd>
								{{ activePoint.isFastest
									? 'Fastest (1.0x)'
									: `${formatSpeedRatio(activePoint.speedRatio)} slower` }}
							</dd>
						</div>
						<div class="flex justify-between gap-2 border-t border-[var(--border)] pt-1">
							<dt class="text-[var(--ink-muted)]">
								Score (k={{ speedWeight.toFixed(2) }})
							</dt>
							<dd class="font-semibold">
								{{ formatScore(activePoint.score) }}
							</dd>
						</div>
					</dl>
				</div>
			</div>

			<!-- Legend + Clipped / Excluded Footnotes -->
			<div
				class="mt-2 flex flex-wrap items-center justify-between gap-2
					border-t border-[var(--border)] pt-3 text-[11px] text-[var(--ink-muted)]"
			>
				<div class="flex flex-wrap items-center gap-4">
					<span class="inline-flex items-center gap-1.5">
						<span
							class="inline-block w-5 border-t-2 border-dashed
								border-[var(--ink)] opacity-60"
						/>
						Pareto frontier ({{ scatterData.frontier.length }} optimal)
					</span>
					<span
						v-if="showIsoScoreLine"
						class="inline-flex items-center gap-1.5"
					>
						<span class="inline-block w-5 border-t-2 border-dotted border-[var(--accent)]" />
						Iso-score line through #1 (slope -{{ speedWeight.toFixed(2) }})
					</span>
					<span
						v-if="clippedAboveCount > 0"
						class="rounded bg-[var(--surface-subtle)] px-2 py-0.5
							font-mono text-[var(--ink-secondary)]"
					>
						{{ clippedAboveCount }}
						outlier{{ clippedAboveCount === 1 ? '' : 's' }} above +10% hidden
					</span>
				</div>
				<span class="font-mono">Click any dot to pin</span>
			</div>

			<!-- Excluded minifiers strip -->
			<div
				v-if="scatterData.excluded.length > 0"
				class="mt-2.5 flex flex-wrap items-center gap-1.5 rounded-lg
					bg-[var(--surface-subtle)] px-3 py-2 text-[11px]"
			>
				<span class="font-medium text-[var(--ink-secondary)]">
					Not plotted{{ scope === 'corpus' ? ' (incomplete corpus)' : '' }}:
				</span>
				<span
					v-for="item in scatterData.excluded"
					:key="item.name"
					class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono"
					:class="item.isError ? 'badge-error' : 'badge-timeout'"
				>
					{{ minifiersByName[item.name]?.shortName ?? item.name }}
					<span class="opacity-80">
						(<template v-if="item.passed !== undefined">
							{{ item.passed }}/{{ item.total }},
						</template>{{ item.reason }})
					</span>
				</span>
			</div>
		</div>
	</section>
</template>
