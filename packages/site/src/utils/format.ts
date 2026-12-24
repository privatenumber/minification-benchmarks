export const formatBytes = (bytes: number): string => {
	if (bytes >= 1_000_000) {
		return `${(bytes / 1_000_000).toFixed(2)} MB`;
	}
	if (bytes >= 1000) {
		return `${(bytes / 1000).toFixed(bytes >= 100_000 ? 0 : 1)} kB`;
	}
	return `${bytes} B`;
};

export const formatExactBytes = (bytes: number): string => `${bytes.toLocaleString('en-US')} B`;

export const formatMilliseconds = (milliseconds: number): string => {
	if (milliseconds >= 10_000) {
		return `${(milliseconds / 1000).toFixed(1)} s`;
	}
	if (milliseconds >= 1000) {
		return `${(milliseconds / 1000).toFixed(2)} s`;
	}
	if (milliseconds >= 10) {
		return `${Math.round(milliseconds).toLocaleString('en-US')} ms`;
	}
	return `${milliseconds.toFixed(1)} ms`;
};

export const formatPercentOverhead = (percent: number): string => {
	if (percent < 0.005) {
		return '0.00%';
	}
	return `+${percent.toFixed(percent >= 10 ? 1 : 2)}%`;
};

export const formatSignedPercent = (percent: number): string => {
	const prefix = percent > 0 ? '+' : '';
	return `${prefix}${percent.toFixed(1)}%`;
};

export const formatSpeedRatio = (ratio: number): string => {
	if (ratio <= 1.005) {
		return '1.0x';
	}
	if (ratio >= 10) {
		return `${Math.round(ratio)}x`;
	}
	return `${ratio.toFixed(1)}x`;
};

export const formatScore = (score: number): string => {
	if (!Number.isFinite(score)) {
		return '-';
	}
	return score.toFixed(2);
};

export const formatShortDate = (isoDate: string): string => {
	const parsed = new Date(isoDate);
	if (Number.isNaN(parsed.getTime())) {
		return isoDate;
	}
	return new Intl.DateTimeFormat('en-US', {
		month: 'short',
		day: 'numeric',
		year: 'numeric',
		timeZone: 'UTC',
	}).format(parsed);
};

export const formatMonthYear = (isoDate: string): string => {
	const parsed = new Date(`${isoDate.slice(0, 10)}T00:00:00Z`);
	if (Number.isNaN(parsed.getTime())) {
		return isoDate;
	}
	return new Intl.DateTimeFormat('en-US', {
		month: 'short',
		year: '2-digit',
		timeZone: 'UTC',
	}).format(parsed);
};
