import assert from 'node:assert/strict';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { commentMark } from 'comment-mark';
import { expect, test } from 'manten';
import type { Minifier } from '../../types.ts';
import { getAnalyzedData, getChampion } from '../../update-readme/analyzed-data.ts';
import { generateAnalysis, getAiAnalysis, getAnalysisPrompt } from '../../update-readme/ai-analysis/index.ts';
import { formatCall, getRounds } from '../../update-readme/ai-analysis/rounds.ts';

const entry = (result: Minifier['result']): Minifier => ({
	minifierPath: 'test.ts',
	version: '1',
	configHash: '',
	node: process.version,
	result,
});

const success = (minifiedBytes: number, minzippedBytes: number, time: number) => entry({
	data: {
		minifiedBytes,
		minzippedBytes,
		time,
		runs: 1,
	},
});

const artifact = (size: number, gzipSize: number, minified: Record<string, Minifier>) => ({
	version: '1',
	filePath: '/index.js',
	size,
	gzipSize,
	minified,
});

const race = () => getAnalyzedData({
	large: artifact(500, 200, {
		alpha: success(180, 149, 11),
		beta: success(228, 90, 10),
	}),
	small: artifact(400, 250, {
		alpha: success(160, 100, 10),
		beta: success(180, 105, 11),
	}),
});

const mockModel = (reply: unknown, finishReason = 'stop') => {
	const requests: string[] = [];
	const provider = createOpenAICompatible({
		name: 'test',
		baseURL: 'https://example.invalid',
		supportsStructuredOutputs: true,
		fetch: async (_url, options) => {
			requests.push(String(options?.body));
			return Response.json({
				choices: [{
					message: {
						role: 'assistant',
						content: JSON.stringify(reply),
					},
					finish_reason: finishReason,
				}],
			});
		},
	});
	return {
		model: provider.chatModel('glm-5.3'),
		requests,
	};
};

test('calls follow the tables, not gzip order or the order of response keys', async () => {
	const data = race();
	const { model, requests } = mockModel({
		calls: {
			large: 'Alpha led by {rawGap}. After gzip? Beta by {gzipGap}!',
			small: 'First win for alpha. Can beta catch up?',
		},
		showdown: '### Best minifier\nAlpha wins the tiebreak.',
	});
	const tables = ['<div>small</div>', '<div>large</div>'];
	const template = '<!-- benchmarks:start --><!-- benchmarks:end -->\n<!-- aiAnalysis:start --><!-- aiAnalysis:end -->';
	const run = (readme: string) => getAiAnalysis([], new Map(), data, tables, readme, model);
	const output = await run(template);
	assert.ok(output?.analysis);
	assert.equal(requests.length, 1);
	expect(JSON.parse(requests[0])).toMatchObject({
		max_tokens: 4096,
		reasoning_effort: 'low',
		response_format: {
			type: 'json_schema',
			json_schema: { schema: { properties: { calls: { required: ['small', 'large'] } } } },
		},
	});
	assert.match(output.systemPrompt, /Round 1: npm package "small".*Round 2: npm package "large"/s);
	assert.match(output.analysis, /^\*\*Champion: alpha\*\*, with 1 of 2 round wins/);
	assert.equal(output.benchmarks, [
		'<div>small</div>',
		'> __Round 1 · small__<br>\n> First win for alpha. Can beta catch up?',
		'----',
		'<div>large</div>',
		'> __Round 2 · large__<br>\n> Alpha led by 48 bytes. After gzip? Beta by 59 bytes!',
	].join('\n\n'));

	const readme = commentMark(template, {
		benchmarks: output.benchmarks,
		aiAnalysis: output.analysis,
	}).toString();
	assert.deepEqual(await run(readme), { systemPrompt: output.systemPrompt });
	assert.equal(requests.length, 1);
	assert.ok(await run(readme.replace('First win', 'Different call')));
	tables[0] = '<div>updated table</div>';
	assert.ok(await run(readme));
	assert.equal(requests.length, 3);
});

test('ties count for both tools, all failures break streaks and eliminations stay final', () => {
	const tie = success(120, 80, 10);
	const timeout = entry({ error: { message: 'timeout' } });
	const failure = entry({ error: { message: 'invalid output' } });
	const round = (index: number, alpha: Minifier, beta: Minifier) => artifact(
		300 * index,
		200 * index,
		{
			alpha,
			beta,
		},
	);
	const data = getAnalyzedData({
		one: round(1, tie, tie),
		two: round(2, tie, timeout),
		three: round(3, failure, timeout),
		four: round(4, timeout, tie),
	});
	const [one, two, three, four] = getRounds(data);
	assert.equal(one.slots.score, 'alpha 1, beta 1');
	assert.match(one.facts, /\{gzipGap\}=0 bytes \(tie\)/);
	assert.match(two.facts, /alpha: 2 in a row/);
	assert.equal(two.slots.gzipGap, undefined);
	assert.match(three.facts, /No tool completed/);
	assert.match(three.facts, /alpha: failed/);
	assert.match(three.facts, /beta: timeout/);
	assert.deepEqual(three.slots, { score: 'alpha 2, beta 1' });
	assert.match(four.facts, /beta: 1 in a row/);
	assert.equal(getChampion(data).champion?.name, 'beta');
});

test('rejects invalid calls, unexpected packages and truncated responses without another request', async () => {
	const request = await getAnalysisPrompt([], new Map(), race());
	const valid = {
		small: 'Alpha leads.',
		large: 'Beta answers.',
	};
	const invalidCalls = [
		'  ',
		'Line one\n# Heading',
		'Here comes <!-- benchmarks:end -->',
		'The margin is 99 bytes.',
		'The margin is {unknown}.',
		'Again! '.repeat(36),
	].map(large => ({
		...valid,
		large,
	}));
	for (const calls of [
		{ small: 'Missing the other round.' },
		{
			...valid,
			extra: 'Wrong round.',
		},
		...invalidCalls,
	]) {
		const { model, requests } = mockModel({
			calls,
			showdown: 'Recap',
		});
		await assert.rejects(generateAnalysis(model, request));
		assert.equal(requests.length, 1);
	}
	const truncated = mockModel({
		calls: valid,
		showdown: 'Recap',
	}, 'length');
	await assert.rejects(generateAnalysis(truncated.model, request), /Incomplete AI analysis/);
	assert.equal(truncated.requests.length, 1);
	assert.equal(formatCall('D3 changes everything!', {}), 'D3 changes everything!');
});
