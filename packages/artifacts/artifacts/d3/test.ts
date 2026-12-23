import assert from 'node:assert/strict';
import type d3 from 'd3';
import { defineTest } from '../../utils/define-test.ts';
import { withDomContainer } from '../../utils/dom.ts';

export default defineTest<typeof d3>({
	run: async (d3) => {
		const scale = d3.scaleLinear().domain([0, 100]).range([0, 500]).clamp(true);
		assert.strictEqual(scale(50), 250);
		assert.strictEqual(scale(150), 500);
		assert.strictEqual(scale.invert(250), 50);

		assert.deepStrictEqual(d3.extent([12, 4, 29, 8]), [4, 29]);
		assert.deepStrictEqual(d3.range(0, 10, 2), [0, 2, 4, 6, 8]);

		const line = d3.line<[number, number]>()
			.x(point => point[0])
			.y(point => point[1]);
		assert.strictEqual(line([[0, 0], [10, 20], [30, 5]]), 'M0,0L10,20L30,5');

		await withDomContainer((container) => {
			const svg = d3.select(container)
				.append('svg')
				.attr('width', 500)
				.attr('height', 100);

			const renderPoints = (values: number[]) => {
				svg.selectAll<SVGCircleElement, number>('circle')
					.data(values)
					.join('circle')
					.style('fill', 'green')
					.attr('r', 10)
					.attr('cx', value => scale(value))
					.attr('cy', 50);
			};

			renderPoints([10, 50, 90]);
			const initialCircles = Array.from(container.querySelectorAll('circle'));
			assert.strictEqual(initialCircles.length, 3);
			assert.deepStrictEqual(
				initialCircles.map(circle => circle.getAttribute('cx')),
				['50', '250', '450'],
			);

			renderPoints([20, 80]);
			const updatedCircles = Array.from(container.querySelectorAll('circle'));
			assert.strictEqual(updatedCircles.length, 2);
			assert.deepStrictEqual(
				updatedCircles.map(circle => circle.getAttribute('cx')),
				['100', '400'],
			);
		});
	},
});
