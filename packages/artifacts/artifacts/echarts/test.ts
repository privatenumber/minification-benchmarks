import assert from 'node:assert/strict';
import type * as echarts from 'echarts';
import { defineTest } from '../../utils/define-test.ts';
import { withDomContainer } from '../../utils/dom.ts';

type MinimalCanvasContext = {
	font: string;
	measureText: (text: string) => { width: number };
};

export default defineTest<typeof echarts>({
	run: async (echarts) => {
		const originalGetContext = HTMLCanvasElement.prototype.getContext;
		HTMLCanvasElement.prototype.getContext = (() => ({
			font: '',
			measureText: (text: string) => ({ width: text.length * 7 }),
		} satisfies MinimalCanvasContext)) as unknown as typeof originalGetContext;

		try {
			await withDomContainer((container) => {
				const chart = echarts.init(container, undefined, {
					renderer: 'svg',
					width: 400,
					height: 300,
				});

				try {
					chart.setOption({
						animation: false,
						title: { text: 'Weekly' },
						xAxis: {
							type: 'category',
							data: ['Mon', 'Tue', 'Wed'],
						},
						yAxis: { type: 'value' },
						series: [
							{
								name: 'Bars',
								type: 'bar',
								data: [10, 20, 30],
							},
							{
								name: 'Trend',
								type: 'line',
								data: [15, 25, 35],
							},
						],
					});

					const option = chart.getOption() as {
						xAxis: Array<{ data: string[] }>;
						series: Array<{
							name: string;
							data: number[];
						}>;
					};
					assert.deepStrictEqual(option.xAxis[0].data, ['Mon', 'Tue', 'Wed']);
					assert.deepStrictEqual(option.series[0].data, [10, 20, 30]);
					assert.deepStrictEqual(option.series[1].data, [15, 25, 35]);

					const svg = container.querySelector('svg');
					assert.ok(svg);
					assert.ok(svg.querySelectorAll('path').length >= 5);

					const labels = new Set(
						Array.from(svg.querySelectorAll('text')).map(textElement => textElement.textContent),
					);
					for (const expectedLabel of ['Weekly', 'Mon', 'Tue', 'Wed']) {
						assert.ok(labels.has(expectedLabel), `Missing SVG label "${expectedLabel}"`);
					}
				} finally {
					chart.dispose();
				}
			});
		} finally {
			HTMLCanvasElement.prototype.getContext = originalGetContext;
		}
	},
});
