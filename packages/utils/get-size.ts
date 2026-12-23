import zlib from 'node:zlib';

// Quality 6 matches standard CDN / web-server Brotli compression (Cloudflare, nginx)
// and compresses minified TypeScript (3.5 MB) in ~45ms vs ~3.4s at quality 11.
export const BROTLI_QUALITY = 6;

// Level 11 matches gzip-9's CPU budget (~54ms on minified TypeScript, ~190ms raw) while
// approaching Brotli quality 6 compression (default level 3 is larger than gzip-9 on JS).
export const ZSTD_LEVEL = 11;

export const getSize = (
	code: string | Buffer,
) => Buffer.byteLength(code, 'utf8');

export const getGzipSize = (
	code: string | Buffer,
) => zlib.gzipSync(code, { level: zlib.constants.Z_BEST_COMPRESSION }).length;

export const getBrotliSize = (
	code: string | Buffer,
	quality = BROTLI_QUALITY,
) => zlib.brotliCompressSync(code, {
	params: {
		[zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
		[zlib.constants.BROTLI_PARAM_QUALITY]: quality,
		[zlib.constants.BROTLI_PARAM_SIZE_HINT]: getSize(code),
	},
}).length;

export const getZstdSize = (
	code: string | Buffer,
	level = ZSTD_LEVEL,
) => zlib.zstdCompressSync(code, {
	params: {
		[zlib.constants.ZSTD_c_compressionLevel]: level,
	},
}).length;
