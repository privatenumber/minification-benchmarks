import type { Task } from 'tasuku';
import type { ArtifactLoaded } from '@minification-benchmarks/artifacts';
import { saveResults } from '@minification-benchmarks/data';
import type { MinifierInstance } from './types.ts';
import { benchmarkMinifier } from './benchmark.ts';

export const benchmarkMinifiers = async (
	artifact: ArtifactLoaded,
	minifiers: MinifierInstance[],
	sampleSize: number,
	task: Task,
) => task.group(
	task => minifiers.flatMap(
		minifier => task(
			minifier.minifier.name + (minifier.instance === 'default' ? '' : ` (${minifier.instance})`),
			async ({ setStatus }) => {
				const result = await benchmarkMinifier(
					artifact.name,
					minifier.minifier.minifierPath!,
					minifier.instance,
					sampleSize,
					setStatus,
				);

				await saveResults(artifact, minifier.minifier, minifier.instance, result);
			},
		),
	),
);
