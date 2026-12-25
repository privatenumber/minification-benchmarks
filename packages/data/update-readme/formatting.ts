export const formatMs = (
	ms: number,
) => `${ms.toLocaleString(undefined, { maximumFractionDigits: 0 })} ms`;

export const roundTo = (value: number, place = 0) => {
	const factor = 10 ** place;
	return Math.round(value * factor) / factor;
};

export const percent = (
	from: number,
	to: number,
) => roundTo((to - from) / from, 2).toLocaleString(undefined, {
	style: 'percent',
});

export const formatOverhead = (pct: number) => (pct <= 0 ? '0%' : `+${roundTo(pct, 1).toFixed(1)}%`);
export const formatSpeedRatio = (ratio: number) => `${ratio < 10 ? ratio.toFixed(1) : Math.round(ratio)}x`;
