import type { SiteData } from './types.ts';

// Replaced at Vite dev/build time with generated benchmark data from scripts/build-data.ts
export const siteData: SiteData = {
	generatedAt: '',
	dataCommit: null,
	dataUpdatedAt: null,
	nodeVersion: '',
	availableMetrics: ['minzipped', 'minified'],
	totalOriginalBytes: {
		minified: 0,
		minzipped: 0,
	},
	artifacts: [],
	minifiers: [],
	history: {},
	historyMeta: {
		baselineArtifacts: [],
		rawPoints: 0,
		isShallow: true,
		commitsAnalyzed: 0,
		firstDate: '',
		lastDate: '',
		totalPoints: 0,
	},
};
