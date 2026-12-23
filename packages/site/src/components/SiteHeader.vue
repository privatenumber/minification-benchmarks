<script setup lang="ts">
import { computed } from 'vue';
import type { SiteData } from '../types.ts';
import { formatBytes, formatShortDate } from '../utils/format.ts';

const props = defineProps<{
	siteData: SiteData;
	isDark: boolean;
}>();

const emit = defineEmits<{
	toggleTheme: [];
}>();

const updatedLabel = computed(() => (
	props.siteData.dataUpdatedAt
		? formatShortDate(props.siteData.dataUpdatedAt)
		: formatShortDate(props.siteData.generatedAt)
));

const repoUrl = 'https://github.com/privatenumber/minification-benchmarks';
const discussionUrl = `${repoUrl}/discussions/807`;

const commitUrl = computed(() => (
	props.siteData.dataCommit
		? `${repoUrl}/commit/${props.siteData.dataCommit}`
		: repoUrl
));

const corpusSummary = computed(() => (
	`${props.siteData.artifacts.length} artifacts (`
	+ `${formatBytes(props.siteData.totalOriginalBytes.minified)} raw / `
	+ `${formatBytes(props.siteData.totalOriginalBytes.minzipped)} gzip)`
));
</script>

<template>
	<header class="border-b border-[var(--border)] bg-[var(--surface)]">
		<div class="mx-auto max-w-7xl px-4 py-5 sm:px-6 lg:px-8">
			<div class="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
				<div class="space-y-2">
					<div class="flex flex-wrap items-center gap-2.5">
						<h1 class="text-xl font-semibold tracking-tight sm:text-2xl">
							JS Minification Benchmarks
						</h1>
						<span
							class="rounded-full border border-[var(--border)]
								bg-[var(--surface-subtle)] px-2.5 py-0.5 font-mono
								text-xs text-[var(--ink-secondary)]"
						>
							Interactive Explorer
						</span>
					</div>
					<p class="max-w-3xl text-sm leading-relaxed text-[var(--ink-secondary)]">
						Pareto frontier plots, adjustable size and speed scoring,
						subset comparisons, and version release progressions mined from git history.
					</p>
					<div
						class="flex flex-wrap items-center gap-x-4 gap-y-1 pt-0.5
							font-mono text-xs text-[var(--ink-muted)] tabular-nums"
					>
						<span>{{ corpusSummary }}</span>
						<span>{{ siteData.minifiers.length }} minifiers</span>
						<span>{{ siteData.historyMeta.commitsAnalyzed }} commits mined</span>
						<span>
							Data: {{ updatedLabel }}
							<template v-if="siteData.dataCommit">
								(<a
									:href="commitUrl"
									target="_blank"
									rel="noopener noreferrer"
									class="link-subtle"
								>{{ siteData.dataCommit }}</a>)
							</template>
						</span>
						<span v-if="siteData.nodeVersion && siteData.nodeVersion !== 'unknown'">
							Node {{ siteData.nodeVersion }}
						</span>
					</div>
				</div>

				<div class="flex shrink-0 items-center gap-2">
					<a
						:href="discussionUrl"
						target="_blank"
						rel="noopener noreferrer"
						class="btn-outline"
					>
						Discussion #807
					</a>
					<a
						:href="repoUrl"
						target="_blank"
						rel="noopener noreferrer"
						class="btn-outline"
					>
						GitHub
					</a>
					<button
						type="button"
						:aria-label="isDark ? 'Switch to light theme' : 'Switch to dark theme'"
						class="btn-subtle"
						@click="emit('toggleTheme')"
					>
						<svg
							v-if="isDark"
							class="h-3.5 w-3.5"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2"
							stroke-linecap="round"
							stroke-linejoin="round"
							aria-hidden="true"
						>
							<circle
								cx="12"
								cy="12"
								r="4"
							/>
							<path
								d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41
									M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"
							/>
						</svg>
						<svg
							v-else
							class="h-3.5 w-3.5"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2"
							stroke-linecap="round"
							stroke-linejoin="round"
							aria-hidden="true"
						>
							<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
						</svg>
						<span>{{ isDark ? 'Light' : 'Dark' }}</span>
					</button>
				</div>
			</div>
		</div>
	</header>
</template>
