import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { generateText, Output, type LanguageModel } from 'ai';
import { z } from 'zod';
import type { MinifierLoaded } from '@minification-benchmarks/minifiers';
import { getChampion, type AnalyzedData } from '../analyzed-data.ts';
import { getMessage } from './get-message.ts';
import { formatCall, getRounds, renderBenchmarks } from './rounds.ts';

const apiKey = process.env.OPENCODE_GO_API_KEY;
export const createAnalysisProvider = (session = 'minification-benchmarks-ai-analysis') => createOpenAICompatible({
	name: 'opencode-go',
	baseURL: 'https://opencode.ai/zen/go/v1',
	apiKey,
	supportsStructuredOutputs: true,
	// Go requires non-OpenCode clients to identify themselves and send a
	// stable session ID per conversation.
	// https://opencode.ai/docs/go/#where-can-i-use-it
	headers: {
		'User-Agent': 'minification-benchmarks/1.0',
		'x-opencode-session': session,
	},
});
const modelId = 'glm-5.3';
const defaultModel = apiKey ? createAnalysisProvider().chatModel(modelId) : undefined;
const temperature = 0;
const settings = {
	maxRetries: 0,
	maxOutputTokens: 4096,
	reasoning: 'low',
} as const;

export const getAnalysisPrompt = async (
	minifiers: MinifierLoaded[],
	publishDates: Map<string, Date>,
	data: AnalyzedData,
) => {
	const rounds = getRounds(data);
	const instructions = await fs.readFile(new URL('system-prompt.txt', import.meta.url), 'utf8');
	return {
		instructions,
		prompt: getMessage(minifiers, publishDates, data, rounds),
		rounds,
	};
};

export const generateAnalysis = async (
	model: LanguageModel,
	{ instructions, prompt, rounds }: Awaited<ReturnType<typeof getAnalysisPrompt>>,
	modelTemperature?: number,
) => {
	const paragraph = z.string().trim().refine(text => text.length > 0 && !text.includes('<!--'));
	const schema = z.strictObject({
		calls: z.strictObject(Object.fromEntries(rounds.map(({ name }) => [name, paragraph]))),
		showdown: paragraph,
	});
	const result = await generateText({
		model,
		instructions,
		prompt,
		temperature: modelTemperature,
		...settings,
		abortSignal: AbortSignal.timeout(180_000),
		output: Output.object({ schema }),
	});
	if (result.finishReason !== 'stop') {
		throw new Error(`Incomplete AI analysis: ${result.finishReason}`);
	}
	const { calls, showdown } = result.output;
	return {
		calls: new Map(rounds.map(({ name, slots }) => [name, formatCall(calls[name], slots)])),
		text: showdown,
		usage: result.usage,
	};
};

export const getAiAnalysis = async (
	minifiers: MinifierLoaded[],
	publishDates: Map<string, Date>,
	data: AnalyzedData,
	tables: string[],
	readme: string,
	model: LanguageModel | undefined = defaultModel,
) => {
	if (!model && process.env.CI) {
		throw new Error('OPENCODE_GO_API_KEY is required in CI');
	}

	const request = await getAnalysisPrompt(minifiers, publishDates, data);
	const { instructions, prompt, rounds } = request;
	const systemPrompt = `${instructions}\n\n${prompt}`;
	const fingerprint = (benchmarks: string, analysis: string) => createHash('sha256')
		.update(JSON.stringify([
			modelId, temperature, settings, systemPrompt, tables, benchmarks, analysis,
		]))
		.digest('hex');
	// Bind all calls to the same recap. An early result can change a later callback.
	const previous = readme.match(/<!-- benchmarks:start -->\n(.*?)\n<!-- benchmarks:end -->/s);
	const recap = readme.match(/<!-- aiAnalysis:start -->\n(.*?)\n<!-- commentary:([a-f0-9]+) -->\n<!-- aiAnalysis:end -->/s);
	if (previous && recap && fingerprint(previous[1], recap[1]) === recap[2]) {
		return { systemPrompt };
	}
	if (!model) {
		console.warn('Skipping AI analysis due to missing OPENCODE_GO_API_KEY');
		return { benchmarks: tables.join('\n\n----\n\n') };
	}

	const { calls, text, usage } = await generateAnalysis(model, request, temperature);
	if (usage.totalTokens !== undefined) {
		console.log('AI analysis token usage:', usage);
	}
	const { champion } = getChampion(data);
	const headline = champion
		? `**Champion: ${champion.name}**, with ${champion.wins} of ${data.length} round wins by the ranking above.\n\n`
		: '';

	const benchmarks = renderBenchmarks(tables, rounds, calls);
	const analysis = headline + text.replaceAll('\n---\n', '');
	return {
		benchmarks,
		systemPrompt,
		analysis: `${analysis}\n<!-- commentary:${fingerprint(benchmarks, analysis)} -->`,
	};
};
