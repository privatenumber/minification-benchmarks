declare module 'babel-minify' {
	export default function babelMinify(
		code: string,
		minifyOptions: Record<string, unknown> | undefined,
		overrides?: {
			sourceMaps?: boolean;
			sourceType?: 'module' | 'script';
			comments?: boolean;
		},
	): { code: string };
}
