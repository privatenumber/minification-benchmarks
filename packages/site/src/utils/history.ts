import type { HistoryPoint, SizeMetric } from '../types.ts';

export type HistoryMode = SizeMetric | 'time' | 'ratio';

export const getHistoryValue = (point: HistoryPoint, mode: HistoryMode, artifactCount: number) => {
	if (mode === 'ratio') {
		return point.originalMinzippedBytes > 0
			? (point.minzippedBytes / point.originalMinzippedBytes) * 100
			: null;
	}
	if (point.passed !== artifactCount) {
		return null;
	}
	return mode === 'time' ? point.time : point[`${mode}Bytes`] ?? null;
};
