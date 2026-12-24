import fs from 'node:fs';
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
	'bench/benchmark/worker.ts',
	'bench/benchmark-all/benchmark.ts',
	'bench/benchmark-all/benchmark-artifacts.ts',
	'bench/benchmark-all/benchmark-minifiers.ts',
	'bench/benchmark-all/cli.ts',
	'bench/utils/stats.ts',
	'utils/get-size.ts',
	'utils/truncate-diagnostics.ts',
	'artifacts/utils/artifact.ts',
	'artifacts/utils/block-console.ts',
	'artifacts/utils/define-test.ts',
	'artifacts/utils/dom.ts',
	'artifacts/utils/import-string.ts',
	'artifacts/utils/load-artifact.ts',
	'artifacts/utils/require-string.ts',
	'artifacts/utils/unpreserve-comments.ts',
	'minifiers/utils/create-minifier.ts',
	'minifiers/utils/get-minifier.ts',
	'minifiers/utils/run-minifier.ts',
] as const;

export const computeBenchHarnessHash = () => {
	const hash = crypto.createHash('sha256');
	for (const relativeFile of harnessFiles) {
		const content = fs.readFileSync(path.join(packagesDirectory, relativeFile));
		hash.update(relativeFile).update('\0').update(content).update('\0');
	}
	return hash.digest('hex').slice(0, 10);
};

let cachedBenchHarnessHash: string | undefined;

export const getBenchHarnessHash = () => {
	cachedBenchHarnessHash ??= computeBenchHarnessHash();
	return cachedBenchHarnessHash;
};
