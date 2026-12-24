import {
	computed,
	onMounted,
	onUnmounted,
	ref,
} from 'vue';
import type { MinifierMetadata } from '../types.ts';

export type ThemeMode = 'light' | 'dark';

const storageKey = 'minbench-theme';

const getInitialTheme = (): ThemeMode => {
	if (typeof document !== 'undefined') {
		const attribute = document.documentElement.dataset.theme;
		if (attribute === 'light' || attribute === 'dark') {
			return attribute;
		}
	}
	if (
		typeof globalThis.matchMedia === 'function'
		&& globalThis.matchMedia('(prefers-color-scheme: dark)').matches
	) {
		return 'dark';
	}
	return 'light';
};

export const useTheme = () => {
	const theme = ref<ThemeMode>(getInitialTheme());
	const hasManualOverride = ref<boolean>(false);

	const applyTheme = (nextTheme: ThemeMode) => {
		theme.value = nextTheme;
		if (typeof document !== 'undefined') {
			document.documentElement.dataset.theme = nextTheme;
		}
	};

	const toggleTheme = () => {
		const nextTheme: ThemeMode = theme.value === 'dark' ? 'light' : 'dark';
		hasManualOverride.value = true;
		applyTheme(nextTheme);
		try {
			localStorage.setItem(storageKey, nextTheme);
		} catch {
			// Storage may be unavailable in private browsing contexts
		}
	};

	let mediaQuery: MediaQueryList | undefined;
	const handleSystemChange = (event: MediaQueryListEvent) => {
		if (!hasManualOverride.value) {
			applyTheme(event.matches ? 'dark' : 'light');
		}
	};

	onMounted(() => {
		try {
			const stored = localStorage.getItem(storageKey);
			hasManualOverride.value = stored === 'light' || stored === 'dark';
		} catch {
			hasManualOverride.value = false;
		}
		mediaQuery = globalThis.matchMedia('(prefers-color-scheme: dark)');
		mediaQuery.addEventListener('change', handleSystemChange);
	});

	onUnmounted(() => {
		mediaQuery?.removeEventListener('change', handleSystemChange);
	});

	const isDark = computed(() => theme.value === 'dark');

	const getMinifierColor = (minifier: MinifierMetadata | undefined): string => {
		if (!minifier) {
			return isDark.value ? '#a1a1aa' : '#52525b';
		}
		return isDark.value ? minifier.colorDark : minifier.colorLight;
	};

	return {
		theme,
		isDark,
		toggleTheme,
		getMinifierColor,
	};
};
