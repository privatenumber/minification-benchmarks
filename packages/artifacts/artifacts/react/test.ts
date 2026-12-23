import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
// Load react-dom (and its scheduler) before dom.ts initializes JSDOM so
// React 17's scheduler does not open a ref'd MessageChannel port that keeps
// the Node event loop alive after validation finishes.
import 'react-dom';
import type react from 'react';
import type reactDom from 'react-dom';
import { defineTest } from '../../utils/define-test.ts';
import { withDomContainer } from '../../utils/dom.ts';

const localRequire = createRequire(import.meta.url);
const reactDomPath = localRequire.resolve('react-dom/cjs/react-dom.production.min.js');
const reactDomRequire = createRequire(reactDomPath);
const executeReactDom = vm.compileFunction(
	fs.readFileSync(reactDomPath, 'utf8'),
	['exports', 'require', 'module'],
	{ filename: reactDomPath },
);

const createReactDom = (reactInstance: typeof react) => {
	const moduleObject = { exports: {} as typeof reactDom };
	executeReactDom(
		moduleObject.exports,
		(specifier: string) => (
			specifier === 'react'
				? reactInstance
				: reactDomRequire(specifier)
		),
		moduleObject,
	);
	return moduleObject.exports;
};

export default defineTest<typeof react>({
	run: async (React) => {
		const { render, unmountComponentAtNode } = createReactDom(React);

		await withDomContainer((container) => {
			assert.ok(document.body.contains(container));

			let memoizedRenderCount = 0;
			let memoComputations = 0;
			const capturedSpan: { current: HTMLSpanElement | null } = { current: null };
			let incrementCount: (() => void) | undefined;
			let bumpNoise: (() => void) | undefined;

			const StaticBadge = React.memo(({ label }: { label: string }) => {
				memoizedRenderCount += 1;
				return React.createElement('b', null, label);
			});

			const ValueDisplay = React.forwardRef<HTMLSpanElement, { text: string }>(
				({ text }, ref) => React.createElement('span', { ref }, text),
			);

			const App = () => {
				const [count, setCount] = React.useState(1);
				const [noise, setNoise] = React.useState(0);
				const displayRef = React.useRef<HTMLSpanElement>(null);

				incrementCount = () => setCount(previous => previous + 1);
				bumpNoise = () => setNoise(previous => previous + 1);

				const squared = React.useMemo(() => {
					memoComputations += 1;
					return count * count;
				}, [count]);

				const items = React.Children.map(
					['a', 'b', 'c'],
					(item, index) => React.createElement('li', { key: item }, `${index}:${item}`),
				);

				React.useLayoutEffect(() => {
					capturedSpan.current = displayRef.current;
				});

				return React.createElement(
					React.Fragment,
					null,
					React.createElement(ValueDisplay, {
						ref: displayRef,
						text: `${count}^2=${squared} (${noise})`,
					}),
					React.createElement(StaticBadge, { label: 'fixed' }),
					React.createElement('ul', { 'data-count': React.Children.count(items) }, items),
				);
			};

			try {
				render(React.createElement(App), container);
				assert.strictEqual(
					container.innerHTML,
					'<span>1^2=1 (0)</span><b>fixed</b><ul data-count="3"><li>0:a</li><li>1:b</li><li>2:c</li></ul>',
				);
				assert.ok(capturedSpan.current);
				assert.strictEqual(capturedSpan.current.tagName, 'SPAN');
				assert.strictEqual(capturedSpan.current.textContent, '1^2=1 (0)');
				assert.strictEqual(memoizedRenderCount, 1);
				assert.strictEqual(memoComputations, 1);

				bumpNoise?.();
				assert.strictEqual(capturedSpan.current.textContent, '1^2=1 (1)');
				assert.strictEqual(memoizedRenderCount, 1);
				assert.strictEqual(memoComputations, 1);

				incrementCount?.();
				assert.strictEqual(capturedSpan.current.textContent, '2^2=4 (1)');
				assert.strictEqual(memoizedRenderCount, 1);
				assert.strictEqual(memoComputations, 2);
			} finally {
				unmountComponentAtNode(container);
			}
		});
	},
});
