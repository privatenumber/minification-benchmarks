import _task, { type Task } from 'tasuku';
import type { ArtifactLoaded } from '@minification-benchmarks/artifacts';
import { hasResults } from '@minification-benchmarks/data';
import { runValidationWorker } from '../benchmark/run-benchmark.ts';
import { benchmarkMinifiers, type BenchmarkRunOptions } from './benchmark-minifiers.ts';
import type { MinifierInstance } from './types.ts';

const byteFormatter = new Intl.NumberFormat('en', {
	notation: 'compact',
	compactDisplay: 'short',
	minimumFractionDigits: 2,
	maximumFractionDigits: 2,
});

const needsArtifactRun = (
	artifact: ArtifactLoaded,
	minifiers: MinifierInstance[],
	sampleSize: number,
	options?: BenchmarkRunOptions,
) => Boolean(options?.force) || minifiers.some(
	({ minifier, instance }) => !hasResults(artifact, minifier, instance, {
		runs: sampleSize,
		warmup: options?.warmup ?? 0,
	}),
);

export const benchmarkArtifacts = async (
	artifacts: ArtifactLoaded[],
	minifiers: MinifierInstance[],
	sampleSize: number,
	options?: BenchmarkRunOptions,
	task: Task = _task,
) => await task.group(
	groupTask => artifacts.map(
		artifact => groupTask(
			artifact.name,
			async ({ task: artifactTask, setOutput, setStatus }) => {
				setOutput(byteFormatter.format(artifact.size).toString());

				if (!needsArtifactRun(artifact, minifiers, sampleSize, options)) {
					return;
				}

				// Run pre-validation once per artifact in an isolated child process
				// instead of repeating it in every minifier sample.
				setStatus('pre-validation');
				const preValidationError = await runValidationWorker({
					artifact: artifact.name,
				});
				if (preValidationError) {
					throw new Error(
						`Pre-validation failed for artifact "${artifact.name}": ${preValidationError.error.message}`,
					);
				}
				setStatus('');

				const benchmarkResults = await benchmarkMinifiers(
					artifact,
					minifiers,
					sampleSize,
					artifactTask,
					options,
				);

				benchmarkResults.clear();
			},
		),
	),
);
