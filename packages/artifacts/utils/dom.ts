import jsdom from 'jsdom-global';

let domWindow: typeof globalThis.window | undefined;

export const withDomContainer = async (
	run: (container: HTMLDivElement) => void | Promise<void>,
) => {
	// React 17's scheduler keeps Node alive with a MessagePort if it sees window at import time.
	const originalWindow = globalThis.window;
	const originalSvgElement = globalThis.SVGElement;
	if (domWindow) {
		globalThis.window = domWindow;
	} else {
		jsdom(undefined, { pretendToBeVisual: true });
		domWindow = globalThis.window;
	}

	// jsdom-global omits SVGElement, which Vue 3 checks when mounting.
	globalThis.SVGElement = globalThis.window.SVGElement;
	document.body.innerHTML = '';
	const container = document.createElement('div');
	document.body.append(container);
	try {
		await run(container);
	} finally {
		document.body.innerHTML = '';
		globalThis.SVGElement = originalSvgElement;
		globalThis.window = originalWindow;
	}
};
