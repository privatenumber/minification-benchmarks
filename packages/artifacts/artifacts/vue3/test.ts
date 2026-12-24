import assert from 'node:assert/strict';
import type * as vue3 from 'vue3';
import { defineTest } from '../../utils/define-test.ts';

export default defineTest<typeof vue3>({
	runWithDom: async ({
		createApp,
		ref,
		computed,
		nextTick,
	}, container) => {
		const count = ref(2);
		const doubled = computed(() => count.value * 2);

		const app = createApp({
			setup: () => ({
				count,
				doubled,
			}),
			template: '<p>{{ count }}:{{ doubled }}</p>',
		});

		app.mount(container);
		try {
			assert.equal(container.innerHTML, '<p>2:4</p>');
			count.value = 21;
			await nextTick();
			assert.equal(container.innerHTML, '<p>21:42</p>');
		} finally {
			app.unmount();
		}
	},
});
