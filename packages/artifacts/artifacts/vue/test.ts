import assert from 'node:assert/strict';
import type { VueConstructor } from 'vue';
import { defineTest } from '../../utils/define-test.ts';
import { withDomContainer } from '../../utils/dom.ts';

type AppViewModel = {
	count: number;
	visible: boolean;
	items: string[];
	readonly doubled: number;
	readonly upperItems: string[];
	$el: HTMLElement;
	$nextTick: () => Promise<void>;
	$destroy: () => void;
};

export default defineTest<VueConstructor>({
	run: async (Vue) => {
		Vue.config.devtools = false;
		Vue.config.productionTip = false;

		await withDomContainer(async (container) => {
			container.innerHTML = '<div id="app"></div>';

			const ItemRow = Vue.extend({
				props: {
					label: {
						type: String,
						required: true,
					},
				},
				template: '<li @click="$emit(\'select\', label)">{{ label }}</li>',
			});

			const watchedCounts: Array<[number, number]> = [];
			const selectedLabels: string[] = [];

			const viewModel = new Vue({
				el: '#app',
				components: {
					ItemRow,
				},
				data: () => ({
					count: 2,
					visible: true,
					items: ['alpha', 'beta'],
				}),
				computed: {
					doubled(): number {
						return (this as unknown as AppViewModel).count * 2;
					},
					upperItems(): string[] {
						return (this as unknown as AppViewModel).items.map(item => item.toUpperCase());
					},
				},
				watch: {
					count(next: number, previous: number) {
						watchedCounts.push([previous, next]);
					},
				},
				methods: {
					onSelect(label: string) {
						selectedLabels.push(label);
					},
				},
				template: '<div><span class="total">{{ doubled }}</span><ul v-if="visible"><item-row v-for="label in upperItems" :key="label" :label="label" @select="onSelect" /></ul><p v-else>hidden</p></div>',
			}) as unknown as AppViewModel;

			try {
				assert.strictEqual(
					viewModel.$el.innerHTML,
					'<span class="total">4</span><ul><li>ALPHA</li><li>BETA</li></ul>',
				);

				const firstItem = viewModel.$el.querySelector('li');
				assert.ok(firstItem);
				firstItem.click();
				assert.deepStrictEqual(selectedLabels, ['ALPHA']);

				viewModel.count = 5;
				viewModel.items.push('gamma');
				await viewModel.$nextTick();

				assert.strictEqual(
					viewModel.$el.innerHTML,
					'<span class="total">10</span><ul><li>ALPHA</li><li>BETA</li><li>GAMMA</li></ul>',
				);
				assert.deepStrictEqual(watchedCounts, [[2, 5]]);

				viewModel.visible = false;
				await viewModel.$nextTick();
				assert.strictEqual(
					viewModel.$el.innerHTML,
					'<span class="total">10</span><p>hidden</p>',
				);
			} finally {
				viewModel.$destroy();
			}
		});
	},
});
