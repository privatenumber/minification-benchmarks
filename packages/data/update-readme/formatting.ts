import type { BenchmarkError } from '@minification-benchmarks/bench/types.ts';

export const formatMs = (
	ms: number,
) => `${ms.toLocaleString('en-US', { maximumFractionDigits: 0 })} ms`;

export const roundTo = (value: number, place = 0) => {
	const factor = 10 ** place;
	return Math.round(value * factor) / factor;
};

export const percent = (
	from: number,
	to: number,
) => roundTo((to - from) / from, 2).toLocaleString('en-US', {
	style: 'percent',
});

export const formatOverhead = (
	pctAboveSmallest: number,
) => `+${(Math.abs(pctAboveSmallest) < 0.005 ? 0 : pctAboveSmallest).toFixed(2)}%`;

export const formatSpeedRatio = (
	ratio: number,
) => `${ratio < 10 ? ratio.toFixed(1) : Math.round(ratio)}x`;

export const getErrorSummary = (
	error: BenchmarkError['error'],
) => (
	error.stage
	|| error.message.split('\n')[0].slice(0, 15)
);
