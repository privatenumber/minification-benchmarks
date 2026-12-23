import jsdom from 'jsdom-global';

// Initialize JSDOM once per process with visual timers so loading multiple
// DOM-based artifact tests does not overwrite shared window globals.
jsdom(undefined, {
	pretendToBeVisual: true,
});

export const withDomContainer = async (
	run: (container: HTMLDivElement) => void | Promise<void>,
) => {
	document.body.innerHTML = '';
	const container = document.createElement('div');
	document.body.append(container);
	try {
		await run(container);
	} finally {
		document.body.innerHTML = '';
	}
};
