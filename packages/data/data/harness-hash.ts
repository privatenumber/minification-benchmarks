import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const packagesDirectory = fileURLToPath(new URL('../..', import.meta.url));

const harnessFiles = [
	'bench/benchmark/cli.ts',
	'bench/benchmark/log.ts',
	'bench/benchmark/minify-worker.ts',
	'bench/benchmark/process-group.ts',
	'bench/benchmark/run-benchmark.ts',
	'bench/benchmark/validate-worker.ts',
	'bench/benchmark-all/benchmark.ts',
	'bench/utils/stats.ts',
	'utils/get-size.ts',
	'artifacts/utils/artifact.ts',
	'artifacts/utils/block-console.ts',
	'artifacts/utils/require-string.ts',
	'artifacts/utils/unpreserve-comments.ts',
] as const;

export const computeBenchHarnessHash = async () => {
	const hash = crypto.createHash('sha256');
	for (const relativeFile of harnessFiles) {
		const content = await fs.readFile(path.join(packagesDirectory, relativeFile));
		hash.update(relativeFile).update('\0').update(content).update('\0');
	}
	return hash.digest('hex').slice(0, 10);
};

let cachedBenchHarnessHash: string | undefined;

export const getBenchHarnessHash = async () => {
	cachedBenchHarnessHash ??= await computeBenchHarnessHash();
	return cachedBenchHarnessHash;
};
