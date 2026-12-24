import { describe, expect, test } from 'manten';
import { getData } from '../../data/index.ts';
import { benchmarkData } from '../fixtures/benchmark-data.ts';
import { getAnalyzedData } from '../../update-readme/analyzed-data.ts';
import { getMessage } from '../../update-readme/ai-analysis/get-message.ts';
import { getAnalysisPrompt } from '../../update-readme/ai-analysis/index.ts';

describe('ai prompt completeness', () => {
	test('getMessage includes all 13 instances, raw & minzipped sizes, timeouts, and every error', () => {
		const analyzed = getAnalyzedData(benchmarkData);
		const message = getMessage([], new Map(), analyzed);

		expect(message).toContain('# Scoring method');
		expect(message).toContain('pctSizeOverhead + 0.3 * log2(time / fastestTime)');
		expect(message).toContain('# Champion');
		expect(message).toContain("The benchmark's champion is oxc-minify, with 8 round wins out of 12");
		expect(message).toContain('# Corpus totals (all 12 artifacts completed)');
		expect(message).toContain('Corpus Pareto frontier: oxc-minify, @tdewolff/minify, bun, @cminify/cminify-linux-x64.');
		expect(message).toContain('# Completion & reliability');

		// Every single one of the 13 minifier instances appears in every single round table
		const allInstances = [
			'@cminify/cminify-linux-x64',
			'@swc/core',
			'@tdewolff/minify',
			'babel-minify',
			'bun',
			'esbuild',
			'google-closure-compiler',
			'oxc-minify',
			'tedivm/jshrink',
			'terser',
			'terser (no compress)',
			'uglify-js',
			'uglify-js (no compress)',
		];

		const roundsSection = message.split('# Race results\n')[1].split('\n# Eliminated')[0];
		const rounds = roundsSection.split(/^## Round /m).slice(1);
		expect(rounds.length).toBe(12);
		expect(roundsSection).toContain('artifact "vue3" from npm package "vue"');

		for (const roundText of rounds) {
			expect(roundText).toContain('| Raw minified | Minzipped | Overhead vs smallest |');
			for (const instance of allInstances) {
				expect(roundText).toContain(`| ${instance} |`);
			}
		}

		// Timeouts are explicitly reported with counts and artifact names
		expect(message).toContain('- terser: 11/12 completed, 1 timeout (typescript), 0 errors (disqualified from overall champion)');
		expect(message).toContain('- uglify-js: 9/12 completed, 3 timeouts (echarts, antd, typescript), 0 errors (disqualified from overall champion)');
		expect(message).toContain('- google-closure-compiler: 8/12 completed, 4 timeouts (victory, echarts, antd, typescript), 0 errors (disqualified from overall champion)');
		expect(roundsSection).toContain('timeout (>10s)');

		// Eliminated section reports ALL errors (not just the first one) AND passing rounds & timeouts
		const eliminatedSection = message.split('# Eliminated\n')[1];
		expect(eliminatedSection).toContain('## babel-minify');
		expect(eliminatedSection).toContain('Completed 5/12 rounds; 4 timeouts (three, echarts, antd, typescript); 3 errors:');
		expect(eliminatedSection).toContain('Failed "d3" in minification stage');
		expect(eliminatedSection).toContain('Failed "terser" in minification stage');
		expect(eliminatedSection).toContain('Failed "victory" in minification stage');

		expect(eliminatedSection).toContain('## tedivm/jshrink');
		expect(eliminatedSection).toContain('Completed 7/12 rounds; 2 timeouts (antd, typescript); 3 errors:');
		expect(eliminatedSection).toContain('Failed "d3" in minification stage');
		expect(eliminatedSection).toContain('Failed "victory" in post-validation stage');
		expect(eliminatedSection).toContain('Failed "echarts" in minification stage');

		// Timeout-only tools are not listed as ## headings under # Eliminated
		expect(eliminatedSection).not.toContain('## terser');
		expect(eliminatedSection).not.toContain('## uglify-js');
		expect(eliminatedSection).not.toContain('## google-closure-compiler');
	});

	test('lists each live artifact and all of its minifier instances in its own round', () => {
		const liveData = getData();
		const message = getMessage([], new Map(), getAnalyzedData(liveData));
		const results = message.split('# Race results\n')[1].split('\n# Eliminated')[0];
		const rounds = new Map(results.split(/^## Round /m).slice(1).map(round => [
			round.match(/^\d+: (?:npm package|artifact) "([^"]+)"/)?.[1],
			round,
		]));
		expect(rounds.size).toBe(Object.keys(liveData).length);
		for (const [name, artifact] of Object.entries(liveData)) {
			const round = rounds.get(name);
			expect(round).toBeDefined();
			for (const minifier of Object.keys(artifact.minified)) {
				expect(round).toContain(`| ${minifier} |`);
			}
		}
	});

	test('getAnalysisPrompt loads the scoring, error and timeout rules', async () => {
		const analyzed = getAnalyzedData(benchmarkData);
		const { instructions, prompt } = await getAnalysisPrompt([], new Map(), analyzed);

		expect(instructions).toContain('pctSizeOverhead + 0.3 * log2(time / fastestTime)');
		expect(instructions).toContain('raw minified size');
		expect(instructions).toContain('timeouts (>10s)');
		expect(instructions).toContain('### Best minifier');
		expect(instructions).toContain('### Honorable mentions');
		expect(instructions).toContain('### Eliminated');
		expect(instructions).toContain('### Closing remarks');
		expect(prompt).toContain('# Race results');
	});
});
