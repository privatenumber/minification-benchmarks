import assert from 'node:assert/strict';
import type jquery from 'jquery';
import { defineTest } from '../../utils/define-test.ts';
import { withDomContainer } from '../../utils/dom.ts';

export default defineTest<typeof jquery>({
	run: async ($) => {
		await withDomContainer((container) => {
			container.innerHTML = `
				<section class="panel">
					<ul class="items">
						<li data-role="item" data-id="10" class="active">Alpha</li>
						<li data-role="item" data-id="20">Beta</li>
						<li data-role="item" data-id="30" class="disabled">Gamma</li>
					</ul>
				</section>
			`;

			const $panel = $(container).find('.panel');
			const $enabledItems = $panel.find('ul.items > li[data-role="item"]:not(.disabled)');
			assert.strictEqual($enabledItems.length, 2);
			assert.deepStrictEqual(
				$enabledItems.map((_, element) => $(element).text()).get(),
				['Alpha', 'Beta'],
			);

			const $first = $enabledItems.first();
			assert.strictEqual($first.attr('data-role'), 'item');
			$first.attr('aria-selected', 'true');
			assert.strictEqual($first.attr('aria-selected'), 'true');

			assert.strictEqual($first.data('id'), 10);
			$first.data('meta', { ready: true });
			assert.deepStrictEqual($first.data('meta'), { ready: true });

			assert.strictEqual($first.hasClass('active'), true);
			$first.addClass('highlighted').removeClass('active');
			assert.strictEqual($first.hasClass('highlighted'), true);
			assert.strictEqual($first.hasClass('active'), false);

			assert.strictEqual($first.closest('section').hasClass('panel'), true);
			assert.strictEqual($first.next().text(), 'Beta');
			assert.strictEqual($first.siblings().length, 2);
			assert.strictEqual($first.siblings().filter('.disabled').text(), 'Gamma');

			const received: string[] = [];
			$first.on('custom:ping', (_event, payload: string) => {
				received.push(payload);
			});
			$first.trigger('custom:ping', ['pong']);
			assert.deepStrictEqual(received, ['pong']);
		});
	},
});
