import jsdom from 'jsdom-global';

let domWindow: typeof globalThis.window | undefined;

export const withDomContainer = async (
	run: (container: HTMLDivElement) => void | Promise<void>,
) => {
	// React 17's scheduler keeps Node alive with a MessagePort if it sees window at import time.
	const originalWindow = globalThis.window;
	if (domWindow) {
		globalThis.window = domWindow;
	} else {
		jsdom(undefined, { pretendToBeVisual: true });
		domWindow = globalThis.window;
	}

	document.body.innerHTML = '';
	const container = document.createElement('div');
	document.body.append(container);
	try {
		await run(container);
	} finally {
		document.body.innerHTML = '';
		globalThis.window = originalWindow;
	}
};
