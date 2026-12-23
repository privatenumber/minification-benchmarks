import assert from 'node:assert/strict';
import { createElement } from 'react';
import { render, unmountComponentAtNode } from 'react-dom';
import type victory from 'victory';
import { defineTest } from '../../utils/define-test.ts';
import { withDomContainer } from '../../utils/dom.ts';

export default defineTest<typeof victory>({
	run: async ({ VictoryChart, VictoryBar, VictoryLine }) => {
		await withDomContainer((container) => {
			const chartElement = createElement(
				VictoryChart,
				{
					width: 400,
					height: 300,
				},
				createElement(VictoryBar, {
					data: [
						{
							x: 1,
							y: 2,
						},
						{
							x: 2,
							y: 4,
						},
						{
							x: 3,
							y: 6,
						},
					],
				}),
				createElement(VictoryLine, {
					data: [
						{
							x: 1,
							y: 3,
						},
						{
							x: 2,
							y: 5,
						},
						{
							x: 3,
							y: 7,
						},
					],
				}),
			);

			try {
				render(chartElement, container);

				assert.ok(container.querySelector('.VictoryContainer'));

				const svg = container.querySelector('svg[role="img"]');
				assert.ok(svg);
				assert.strictEqual(svg.getAttribute('viewBox'), '0 0 400 300');

				const axisLines = svg.querySelectorAll('line');
				assert.strictEqual(axisLines.length, 2);

				const pathDescriptions = Array.from(svg.querySelectorAll('path'))
					.map(pathElement => pathElement.getAttribute('d') ?? '');
				// 3 bar paths + 1 polyline path
				assert.strictEqual(pathDescriptions.length, 4);
				for (const description of pathDescriptions) {
					assert.match(description, /^M\s*-?\d/);
				}

				const linePath = pathDescriptions.at(-1)!;
				assert.match(linePath, /^M[\d.,-]+L[\d.,-]+L[\d.,-]+$/);

				const tickLabels = new Set(
					Array.from(svg.querySelectorAll('text')).map(textElement => textElement.textContent),
				);
				assert.ok(tickLabels.has('1.0'));
				assert.ok(tickLabels.has('7.0'));
			} finally {
				unmountComponentAtNode(container);
			}
		});
	},
});
