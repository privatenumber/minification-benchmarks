import _task, { type Task } from 'tasuku';
import type { ArtifactLoaded } from '@minification-benchmarks/artifacts';
import { runValidation } from './benchmark.ts';
import { benchmarkMinifiers } from './benchmark-minifiers.ts';
import type { MinifierInstance } from './types.ts';

const byteFormatter = new Intl.NumberFormat('en', {
	notation: 'compact',
	compactDisplay: 'short',
	minimumFractionDigits: 2,
	maximumFractionDigits: 2,
});

export const benchmarkArtifacts = async (
	artifacts: ArtifactLoaded[],
	minifiers: MinifierInstance[],
	sampleSize: number,
	task: Task = _task,
) => await task.group(
	task => artifacts.map(
		artifact => task(
			artifact.name,
			async ({ task, setOutput }) => {
				setOutput(byteFormatter.format(artifact.size).toString());

				const preError = await runValidation(artifact.name);
				if (preError) {
					throw new Error(preError.error.message);
				}

				const benchmarkResults = await benchmarkMinifiers(
					artifact,
					minifiers,
					sampleSize,
					task,
				);

				benchmarkResults.clear();
			},
		),
	),
);
