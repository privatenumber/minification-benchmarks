declare module 'zlib' {
	export type ZstdOptions = {
		flush?: number;
		finishFlush?: number;
		chunkSize?: number;
		params?: {
			[key: number]: number | boolean;
		};
		maxOutputLength?: number;
		info?: boolean;
		dictionary?: NodeJS.ArrayBufferView;
	};

	export function zstdCompressSync(
		buffer: InputType,
		options?: ZstdOptions,
	): NonSharedBuffer;

	export namespace constants {
		// eslint-disable-next-line camelcase
		const ZSTD_c_compressionLevel: number;
		const ZSTD_CLEVEL_DEFAULT: number;
	}
}
