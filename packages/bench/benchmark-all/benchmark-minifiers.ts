import type { Task } from 'tasuku';
import type { ArtifactLoaded } from '@minification-benchmarks/artifacts';
import {
	hasResults,
	saveResults,
	type RunnerMetadata,
} from '@minification-benchmarks/data';
import type { MinifierInstance } from './types.ts';
import { benchmarkAverage } from './benchmark.ts';

export type BenchmarkRunOptions = {
	force?: boolean;
	warmup?: number;
	timeout?: number;
	runner?: RunnerMetadata;
};

const getMinifierKey = ({ minifier, instance }: MinifierInstance) => (
	minifier.name + (instance === 'default' ? '' : ` (${instance})`)
);

export const benchmarkMinifiers = async (
	artifact: ArtifactLoaded,
	minifiers: MinifierInstance[],
	sampleSize: number,
	task: Task,
	options?: BenchmarkRunOptions,
) => task.group(
	groupTask => minifiers.flatMap(
		minifier => groupTask(
			getMinifierKey(minifier),
			async ({ setStatus }) => {
				if (
					!options?.force
					&& hasResults(artifact, minifier.minifier, minifier.instance, {
						runs: sampleSize,
						warmup: options?.warmup ?? 0,
					})
				) {
					return;
				}

				const result = await benchmarkAverage(
					artifact.name,
					minifier.minifier.minifierPath!,
					minifier.instance,
					sampleSize,
					{
						setStatus,
						warmup: options?.warmup,
						minifierTimeout: options?.timeout,
					},
				);

				await saveResults(
					artifact,
					minifier.minifier,
					minifier.instance,
					result,
					{ runner: options?.runner },
				);
			},
		),
	),
);
