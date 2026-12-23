import assert from 'node:assert/strict';
import { createElement } from 'react';
import { render, unmountComponentAtNode } from 'react-dom';
import type antd from 'antd';
import { defineTest } from '../../utils/define-test.ts';
import { withDomContainer } from '../../utils/dom.ts';

const textOf = (root: ParentNode, selector: string) => {
	const element = root.querySelector(selector);
	assert.ok(element, `Missing element "${selector}"`);
	return element.textContent;
};

export default defineTest<typeof antd>({
	run: async ({
		Space,
		Button,
		Tag,
		Alert,
		Badge,
		Typography,
	}) => {
		await withDomContainer((container) => {
			const App = () => createElement(
				Space,
				null,
				createElement(Button, { type: 'primary' }, 'Save'),
				createElement(Tag, { color: 'blue' }, 'v4'),
				createElement(Alert, {
					type: 'success',
					message: 'Saved',
					description: 'All changes persisted',
				}),
				createElement(
					Badge,
					{ count: 5 },
					createElement('span', { className: 'inbox-label' }, 'Inbox'),
				),
				createElement(Typography.Text, { strong: true }, 'Status'),
			);

			try {
				render(createElement(App), container);

				assert.ok(container.querySelector('.ant-space'));
				assert.strictEqual(textOf(container, 'button.ant-btn-primary'), 'Save');
				assert.strictEqual(textOf(container, '.ant-tag-blue'), 'v4');
				assert.strictEqual(textOf(container, '.ant-alert-success .ant-alert-message'), 'Saved');
				assert.strictEqual(
					textOf(container, '.ant-alert-success .ant-alert-description'),
					'All changes persisted',
				);
				assert.strictEqual(textOf(container, '.ant-badge .inbox-label'), 'Inbox');
				assert.strictEqual(
					container.querySelector('.ant-badge .ant-badge-count')?.getAttribute('title'),
					'5',
				);
				assert.strictEqual(textOf(container, 'span.ant-typography strong'), 'Status');
			} finally {
				unmountComponentAtNode(container);
			}
		});
	},
});
