import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import type {
	ArtifactFormat,
	BenchmarkErrorSummary,
	BenchmarkSuccessSummary,
	HistoryPoint,
	HistorySeries,
	MinifierArtifactResult,
	MinifierMetadata,
	RuntimeGroup,
	SiteArtifact,
	SiteData,
	SizeMetric,
} from '../src/types.ts';

const execFileAsync = promisify(execFile);

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const siteDirectory = path.resolve(scriptDirectory, '..');
const repositoryRoot = path.resolve(siteDirectory, '..', '..');
const dataJsonRelativePath = 'packages/data/data/data.json';
const dataJsonPath = path.join(repositoryRoot, dataJsonRelativePath);
const outputPath = path.join(siteDirectory, 'src', 'generated', 'site-data.json');

type RawBenchmarkData = {
	minifiedBytes?: number;
	minzippedBytes?: number;
	minifiedSize?: number;
	minzippedSize?: number;
	brotliBytes?: number;
	zstdBytes?: number;
	time?: number;
	medianTime?: number;
	iqrTime?: number;
	runs?: number;
};

type RawBenchmarkError = {
	message?: string;
	stack?: string;
	stage?: string;
};

type RawMinifierEntry = {
	minifierPath?: string;
	version?: string;
	configHash?: string;
	node?: string;
	result?: {
		data?: RawBenchmarkData;
		error?: RawBenchmarkError;
	};
};

type RawArtifactEntry = {
	package?: string;
	format?: ArtifactFormat;
	version: string;
	filePath: string;
	size: number;
	gzipSize: number;
	brotliSize?: number;
	zstdSize?: number;
	minified: Record<string, RawMinifierEntry>;
};

export type RawDataFile = Record<string, RawArtifactEntry>;

type CuratedMinifierInfo = {
	shortName: string;
	language: string;
	runtimeGroup: RuntimeGroup;
	url: string;
	colorLight: string;
	colorDark: string;
	dashed?: boolean;
};

const curatedMinifiers: Record<string, CuratedMinifierInfo> = {
	'oxc-minify': {
		shortName: 'oxc-minify',
		language: 'Rust',
		runtimeGroup: 'native',
		url: 'https://oxc.rs/',
		colorLight: '#059669',
		colorDark: '#34d399',
	},
	'@swc/core': {
		shortName: '@swc/core',
		language: 'Rust',
		runtimeGroup: 'native',
		url: 'https://swc.rs/',
		colorLight: '#d97706',
		colorDark: '#fbbf24',
	},
	'@tdewolff/minify': {
		shortName: 'tdewolff/minify',
		language: 'Go',
		runtimeGroup: 'native',
		url: 'https://github.com/tdewolff/minify',
		colorLight: '#0284c7',
		colorDark: '#38bdf8',
	},
	esbuild: {
		shortName: 'esbuild',
		language: 'Go',
		runtimeGroup: 'native',
		url: 'https://esbuild.github.io/',
		colorLight: '#b45309',
		colorDark: '#facc15',
	},
	bun: {
		shortName: 'bun',
		language: 'Zig',
		runtimeGroup: 'native',
		url: 'https://bun.sh/',
		colorLight: '#db2777',
		colorDark: '#f472b6',
	},
	'@cminify/cminify-linux-x64': {
		shortName: 'cminify',
		language: 'C',
		runtimeGroup: 'native',
		url: 'https://github.com/cminify/cminify',
		colorLight: '#0f766e',
		colorDark: '#2dd4bf',
	},
	terser: {
		shortName: 'terser',
		language: 'JS',
		runtimeGroup: 'managed',
		url: 'https://terser.org/',
		colorLight: '#7c3aed',
		colorDark: '#a78bfa',
	},
	'terser (no compress)': {
		shortName: 'terser (no compress)',
		language: 'JS',
		runtimeGroup: 'managed',
		url: 'https://terser.org/',
		colorLight: '#9333ea',
		colorDark: '#c084fc',
		dashed: true,
	},
	'uglify-js': {
		shortName: 'uglify-js',
		language: 'JS',
		runtimeGroup: 'managed',
		url: 'https://github.com/mishoo/UglifyJS',
		colorLight: '#ea580c',
		colorDark: '#fb923c',
	},
	'uglify-js (no compress)': {
		shortName: 'uglify-js (no compress)',
		language: 'JS',
		runtimeGroup: 'managed',
		url: 'https://github.com/mishoo/UglifyJS',
		colorLight: '#c2410c',
		colorDark: '#fdba74',
		dashed: true,
	},
	'google-closure-compiler': {
		shortName: 'closure-compiler',
		language: 'Java',
		runtimeGroup: 'managed',
		url: 'https://github.com/google/closure-compiler',
		colorLight: '#2563eb',
		colorDark: '#60a5fa',
	},
	'babel-minify': {
		shortName: 'babel-minify',
		language: 'JS',
		runtimeGroup: 'managed',
		url: 'https://github.com/babel/minify',
		colorLight: '#475569',
		colorDark: '#94a3b8',
	},
	'tedivm/jshrink': {
		shortName: 'jshrink',
		language: 'PHP',
		runtimeGroup: 'managed',
		url: 'https://github.com/tedious/JShrink',
		colorLight: '#be123c',
		colorDark: '#fb7185',
	},
};

const fallbackPalette: [string, string][] = [
	['#4f46e5', '#818cf8'],
	['#0891b2', '#22d3ee'],
	['#65a30d', '#a3e635'],
	['#a21caf', '#e879f9'],
];

const getMinifierInfo = (name: string, index: number): CuratedMinifierInfo => {
	const curated = curatedMinifiers[name];
	if (curated) {
		return curated;
	}
	const [colorLight, colorDark] = fallbackPalette[index % fallbackPalette.length];
	return {
		shortName: name,
		language: 'Other',
		runtimeGroup: 'managed',
		url: `https://www.npmjs.com/package/${name}`,
		colorLight,
		colorDark,
	};
};

const roundTenths = (value: number) => Math.round(value * 10) / 10;

const parseSuccessSummary = (raw: RawBenchmarkData): BenchmarkSuccessSummary | undefined => {
	const minifiedBytes = raw.minifiedBytes ?? raw.minifiedSize;
	const minzippedBytes = raw.minzippedBytes ?? raw.minzippedSize;
	const { time } = raw;

	if (
		typeof minifiedBytes !== 'number'
		|| typeof minzippedBytes !== 'number'
		|| typeof time !== 'number'
	) {
		return undefined;
	}

	const summary: BenchmarkSuccessSummary = {
		minifiedBytes,
		minzippedBytes,
		time,
	};

	const optionalFields = ['brotliBytes', 'zstdBytes', 'medianTime', 'iqrTime', 'runs'] as const;
	for (const field of optionalFields) {
		if (typeof raw[field] === 'number') {
			summary[field] = raw[field];
		}
	}

	return summary;
};

const parseErrorSummary = (raw: RawBenchmarkError): BenchmarkErrorSummary => {
	const rawMessage = raw.message ?? 'Unknown error';
	const firstLine = rawMessage.split('\n')[0].trim();
	const trimmedMessage = firstLine.length > 180 ? `${firstLine.slice(0, 177)}...` : firstLine;
	const isTimeout = rawMessage === 'timeout' || raw.stage === 'timeout';

	return {
		message: isTimeout ? 'Timed out (>10 s)' : trimmedMessage,
		...(raw.stage ? { stage: raw.stage } : {}),
		isTimeout,
	};
};

type CommitRecord = {
	sha: string;
	date: string;
};

const readCommitList = async (): Promise<CommitRecord[]> => {
	try {
		const { stdout } = await execFileAsync(
			'git',
			['log', '--reverse', '--format=%H\t%aI', '--', dataJsonRelativePath],
			{
				cwd: repositoryRoot,
				maxBuffer: 10 * 1024 * 1024,
			},
		);
		const trimmed = stdout.trim();
		if (!trimmed) {
			return [];
		}
		return trimmed.split('\n').map((line) => {
			const [sha, date] = line.split('\t');
			return {
				sha,
				date,
			};
		});
	} catch {
		// Git history may be unavailable in exported tarballs or non-git directories
		return [];
	}
};

const readGitBlobsBatch = async (
	commits: CommitRecord[],
): Promise<Map<string, string>> => new Promise((resolve, reject) => {
	const child = spawn('git', ['cat-file', '--batch'], {
		cwd: repositoryRoot,
		stdio: ['pipe', 'pipe', 'pipe'],
	});

	const chunks: Buffer[] = [];
	const errorChunks: Buffer[] = [];

	child.stdout.on('data', (chunk: Buffer) => {
		chunks.push(chunk);
	});
	child.stderr.on('data', (chunk: Buffer) => {
		errorChunks.push(chunk);
	});
	child.on('error', reject);
	child.on('close', (code) => {
		if (code !== 0) {
			reject(new Error(`git cat-file exited with code ${code}: ${Buffer.concat(errorChunks).toString('utf8')}`));
			return;
		}

		const buffer = Buffer.concat(chunks);
		const blobs = new Map<string, string>();
		let offset = 0;

		for (const commit of commits) {
			const headerEnd = buffer.indexOf(0x0A, offset);
			if (headerEnd === -1) {
				break;
			}
			const header = buffer.subarray(offset, headerEnd).toString('utf8');
			offset = headerEnd + 1;

			if (header.endsWith(' missing')) {
				continue;
			}

			const parts = header.split(' ');
			const byteLength = Number(parts[2]);
			if (!Number.isFinite(byteLength) || byteLength < 0) {
				break;
			}

			const content = buffer.subarray(offset, offset + byteLength).toString('utf8');
			blobs.set(commit.sha, content);
			// Skip trailing LF after each object body
			offset += byteLength + 1;
		}

		resolve(blobs);
	});

	const requests = commits.map(commit => `${commit.sha}:${dataJsonRelativePath}\n`).join('');
	child.stdin.end(requests);
});

// The first benchmark snapshot (f171502f) defines the comparison set, even in a shallow checkout.
const baselineArtifacts = new Set([
	'react',
	'moment',
	'jquery',
	'vue',
	'lodash',
	'd3',
	'terser',
	'three',
	'victory',
	'echarts',
	'antd',
	'typescript',
]);

const getArtifactPoint = (
	artifact: RawArtifactEntry,
	minifierName: string,
	commit: CommitRecord,
): HistoryPoint | undefined => {
	const entry = artifact.minified?.[minifierName];
	const data = entry?.result?.data && parseSuccessSummary(entry.result.data);
	if (!entry?.version || !data) {
		return;
	}
	return {
		date: commit.date.slice(0, 10),
		commit: commit.sha.slice(0, 7),
		version: entry.version,
		node: entry.node,
		artifactVersion: artifact.version,
		passed: 1,
		minifiedBytes: data.minifiedBytes,
		minzippedBytes: data.minzippedBytes,
		originalMinzippedBytes: artifact.gzipSize,
		brotliBytes: data.brotliBytes,
		zstdBytes: data.zstdBytes,
		time: data.medianTime ?? data.time,
	};
};

const sumBaseline = (points: HistoryPoint[]): HistoryPoint => {
	const [first] = points;
	const total: HistoryPoint = {
		date: first.date,
		commit: first.commit,
		version: first.version,
		node: first.node,
		passed: points.length,
		minifiedBytes: 0,
		minzippedBytes: 0,
		originalMinzippedBytes: 0,
		brotliBytes: 0,
		zstdBytes: 0,
		time: 0,
	};
	for (const point of points) {
		total.minifiedBytes += point.minifiedBytes;
		total.minzippedBytes += point.minzippedBytes;
		total.originalMinzippedBytes += point.originalMinzippedBytes;
		total.time += point.time;
		for (const metric of ['brotliBytes', 'zstdBytes'] as const) {
			total[metric] = total[metric] === undefined || point[metric] === undefined
				? undefined
				: total[metric] + point[metric];
		}
	}
	return total;
};

const releaseFields = [
	'version',
	'artifactVersion',
	'originalMinzippedBytes',
	'passed',
	'minzippedBytes',
	'minifiedBytes',
	'brotliBytes',
	'zstdBytes',
	'node',
] as const;

const shouldKeepHistoryPoint = (
	previous: HistoryPoint | undefined,
	next: HistoryPoint,
) => {
	if (!previous || releaseFields.some(field => previous[field] !== next[field])) {
		return true;
	}
	const relativeTimeDelta = Math.abs(next.time - previous.time) / Math.max(previous.time, 1);
	return relativeTimeDelta >= 0.05;
};

const appendPoint = (series: HistoryPoint[], point: HistoryPoint) => {
	const rounded = {
		...point,
		time: roundTenths(point.time),
	};
	if (shouldKeepHistoryPoint(series.at(-1), rounded)) {
		series.push(rounded);
	}
};

const createHistories = (artifactNames: string[], minifierNames: string[]) => {
	const emptySeries = (): HistorySeries => (
		Object.fromEntries(minifierNames.map(name => [name, []]))
	);
	const history = emptySeries();
	const artifactHistory = Object.fromEntries(artifactNames.map(name => [name, emptySeries()]));
	const names = new Set([...baselineArtifacts, ...artifactNames]);
	let rawPoints = 0;

	const appendSnapshot = (snapshot: RawDataFile, commit: CommitRecord) => {
		for (const minifier of minifierNames) {
			const baseline: HistoryPoint[] = [];
			for (const name of names) {
				const artifact = snapshot[name];
				const point = artifact && getArtifactPoint(artifact, minifier, commit);
				if (!point) {
					continue;
				}
				if (artifactHistory[name]) {
					appendPoint(artifactHistory[name][minifier], point);
				}
				if (baselineArtifacts.has(name) && (artifact.format ?? 'cjs') === 'cjs') {
					baseline.push(point);
				}
			}
			if (baseline.length > 0) {
				rawPoints += 1;
				appendPoint(history[minifier], sumBaseline(baseline));
			}
		}
	};

	return {
		history,
		artifactHistory,
		appendSnapshot,
		get rawPoints() {
			return rawPoints;
		},
	};
};

const parseResult = (entry: RawMinifierEntry): MinifierArtifactResult => {
	const result: MinifierArtifactResult = { version: entry.version ?? 'unknown' };
	if (entry.result?.data) {
		result.data = parseSuccessSummary(entry.result.data);
	} else if (entry.result?.error) {
		result.error = parseErrorSummary(entry.result.error);
	}
	return result;
};

const getOriginalTotals = (artifacts: SiteArtifact[]) => {
	const totals: SiteData['totalOriginalBytes'] = {
		minified: 0,
		minzipped: 0,
		brotli: 0,
		zstd: 0,
	};
	for (const artifact of artifacts) {
		totals.minified += artifact.size;
		totals.minzipped += artifact.gzipSize;
		for (const metric of ['brotli', 'zstd'] as const) {
			const size = artifact[`${metric}Size`];
			totals[metric] = totals[metric] === undefined || size === undefined
				? undefined
				: totals[metric] + size;
		}
	}
	return totals;
};

const parseCurrent = (currentRaw: RawDataFile) => {
	const sortedArtifactEntries = Object.entries(currentRaw)
		.toSorted(([, a], [, b]) => a.size - b.size);
	const minifierMetaMap = new Map<string, RawMinifierEntry>();
	const metrics = new Set<SizeMetric>(['minzipped', 'minified']);
	const artifacts: SiteArtifact[] = sortedArtifactEntries.map(([artifactName, artifact]) => {
		const results: Record<string, MinifierArtifactResult> = {};
		for (const [minifierName, entry] of Object.entries(artifact.minified)) {
			if (!minifierMetaMap.has(minifierName)) {
				minifierMetaMap.set(minifierName, entry);
			}
			const result = parseResult(entry);
			results[minifierName] = result;
			for (const metric of ['brotli', 'zstd'] as const) {
				if (result.data?.[`${metric}Bytes`] !== undefined) {
					metrics.add(metric);
				}
			}
		}

		const packageName = artifact.package ?? artifactName;
		return {
			name: artifactName,
			format: artifact.format ?? 'cjs',
			version: artifact.version,
			filePath: artifact.filePath,
			size: artifact.size,
			gzipSize: artifact.gzipSize,
			...(typeof artifact.brotliSize === 'number' ? { brotliSize: artifact.brotliSize } : {}),
			...(typeof artifact.zstdSize === 'number' ? { zstdSize: artifact.zstdSize } : {}),
			npmUrl: `https://www.npmjs.com/package/${packageName}/v/${artifact.version}`,
			sourceUrl: `https://unpkg.com/${packageName}@${artifact.version}${artifact.filePath}`,
			results,
		};
	});

	const minifierNames = [...minifierMetaMap.keys()].toSorted();
	const minifiers: MinifierMetadata[] = minifierNames.map((name, index) => {
		const rawMeta = minifierMetaMap.get(name)!;
		const info = getMinifierInfo(name, index);
		const sourceUrl = rawMeta.minifierPath
			? `https://github.com/privatenumber/minification-benchmarks/blob/master/packages/minifiers/minifiers/${rawMeta.minifierPath}`
			: info.url;

		return {
			name,
			version: rawMeta.version ?? 'unknown',
			minifierPath: rawMeta.minifierPath ?? '',
			node: rawMeta.node ?? '',
			sourceUrl,
			...info,
		};
	});

	return {
		artifacts,
		minifiers,
		availableMetrics: [...metrics],
	};
};

const parseSnapshot = (text: string) => {
	try {
		return JSON.parse(text) as RawDataFile;
	} catch (error) {
		if (error instanceof SyntaxError) {
			// A malformed historical blob should not discard other releases.
			return undefined;
		}
		throw error;
	}
};

const appendSnapshots = (
	histories: ReturnType<typeof createHistories>,
	commits: CommitRecord[],
	blobs: Map<string, string>,
	currentRaw: RawDataFile,
	generatedAt: string,
) => {
	let commitsAnalyzed = 0;
	for (const commit of commits) {
		const text = blobs.get(commit.sha);
		const snapshot = text && parseSnapshot(text);
		if (snapshot) {
			histories.appendSnapshot(snapshot, commit);
			commitsAnalyzed += 1;
		}
	}
	if (commitsAnalyzed > 0) {
		return commitsAnalyzed;
	}
	histories.appendSnapshot(currentRaw, commits.at(-1) ?? {
		date: generatedAt,
		sha: 'current',
	});
	return 1;
};

export const prepareSiteData = (
	currentRaw: RawDataFile,
	commits: CommitRecord[],
	blobs: Map<string, string>,
): SiteData & { artifactHistory: Record<string, HistorySeries> } => {
	const { artifacts, minifiers, availableMetrics } = parseCurrent(currentRaw);
	const histories = createHistories(
		artifacts.map(artifact => artifact.name),
		minifiers.map(minifier => minifier.name),
	);
	const { history, artifactHistory } = histories;
	const generatedAt = new Date().toISOString();
	const commitsAnalyzed = appendSnapshots(histories, commits, blobs, currentRaw, generatedAt);
	const totalPoints = Object.values(history).reduce((sum, series) => sum + series.length, 0);
	const latestCommit = commits.at(-1);
	const firstDate = (commits[0]?.date ?? generatedAt).slice(0, 10);
	const lastDate = (latestCommit?.date ?? generatedAt).slice(0, 10);

	return {
		generatedAt,
		dataCommit: latestCommit?.sha.slice(0, 7) ?? null,
		dataUpdatedAt: latestCommit?.date ?? null,
		nodeVersion: minifiers.find(minifier => minifier.node)?.node ?? 'unknown',
		availableMetrics,
		totalOriginalBytes: getOriginalTotals(artifacts),
		artifacts,
		minifiers,
		history,
		artifactHistory,
		historyMeta: {
			baselineArtifacts: [...baselineArtifacts],
			rawPoints: histories.rawPoints,
			isShallow: commitsAnalyzed <= 1,
			commitsAnalyzed,
			firstDate,
			lastDate,
			totalPoints,
		},
	};
};

export const buildSiteData = async () => {
	const [raw, commits] = await Promise.all([fs.readFile(dataJsonPath, 'utf8'), readCommitList()]);
	const blobs = commits.length > 1 ? await readGitBlobsBatch(commits) : new Map<string, string>();
	return prepareSiteData(JSON.parse(raw) as RawDataFile, commits, blobs);
};

export const writeSiteData = async () => {
	const { artifactHistory, ...siteData } = await buildSiteData();
	const json = JSON.stringify(siteData);
	const directory = path.dirname(outputPath);
	await fs.mkdir(directory, { recursive: true });
	// Vite loads each artifact's history on demand, separate from the initial baseline.
	await Promise.all(siteData.artifacts.map(({ name }, index) => (
		fs.writeFile(path.join(directory, `history-${index}.json`), JSON.stringify(artifactHistory[name]), 'utf8')
	)));
	await fs.writeFile(outputPath, json, 'utf8');
	return {
		siteData,
		byteLength: Buffer.byteLength(json, 'utf8'),
		outputPath,
	};
};

const isDirectExecution = process.argv[1]
	&& path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
	const { siteData, byteLength } = await writeSiteData();
	const kilobytes = (byteLength / 1024).toFixed(1);
	console.log(
		`Built site data: ${siteData.artifacts.length} artifacts, ${siteData.minifiers.length} minifiers, `
		+ `${siteData.historyMeta.commitsAnalyzed} commits -> ${siteData.historyMeta.totalPoints} history points (${kilobytes} KB)`,
	);
}
