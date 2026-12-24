# Comment unpreserving

`packages/artifacts` neutralizes legal-comment preservation triggers rather than stripping every comment before benchmarking. It uses `oxc-parser` to find comments safely instead of maintaining a custom JavaScript lexer.

## Decision

[`unpreserveComments()`](../../packages/artifacts/utils/unpreserve-comments.ts) removes the preservation triggers in `/*!`, `/**!`, `//!`, `@license`, `@preserve`, and `@cc_on`; it also handles `@cc_on` inside larger words, as required by Terser and UglifyJS. It changes a leading `/*@` to `/* @` so `tedivm/jshrink` drops the comment while AST minifiers can still recognize `/* @__PURE__*/`. The [tests](../../packages/artifacts/tests/specs/unpreserve-comments.ts) cover these cases and comment-like text in JavaScript literals.

Observed with `oxc-parser@0.164.0`: `parseSync()` also returns `#!...` hashbangs and `<!--` and `-->` HTML comments as `type: 'Line'`. The implementation gates replacements on `original.startsWith('/*')` and `original.startsWith('//')` to leave those forms alone.

[`Artifact.loadCode()`](../../packages/artifacts/utils/artifact.ts) caches changed input in a sidecar whose name hashes `unpreserve-comments.ts` and the original artifact bytes. It writes the sidecar to a temporary file and renames it atomically, so CLI minifiers that read a file path, such as Google Closure Compiler, receive the same input without stale sidecars. Unchanged input uses the original file.

## Why unpreserve legal comments instead of stripping all comments

The following measurements were reported on Dec 25, 2026, on macOS arm64 with Node `v26.15.1` at commit `f93643706879e20fbe0169c03b5419903393c3f9`. The corpus contained all 12 benchmark artifacts, totaling 25.93 MB and 118,285 comments. The experiment commands and scripts are not recorded here, so these results are not independently reproducible from this note alone.

### Tree-shaking annotations

The artifacts contained 5,529 `/*#__PURE__*/` annotations: 4,917 in `antd`, 416 in `victory`, 182 in `three`, 12 in `echarts`, and 2 in `vue`. For `antd`, measured output sizes were:

| Minifier | Original | `unpreserveComments` | Strip all comments | Delta (strip all vs unpreserve) | Strip except `__PURE__` |
| --- | ---: | ---: | ---: | ---: | ---: |
| `oxc-minify` | 2,120,154 B | 2,120,154 B | 2,236,196 B | +116,042 B | 2,120,154 B (0 B) |
| `@swc/core` | 2,145,303 B | 2,145,303 B | 2,261,291 B | +115,988 B | 2,145,303 B (0 B) |
| `terser` | 2,244,671 B | 2,244,671 B | 2,266,772 B | +22,101 B | 2,244,671 B (0 B) |
| `esbuild` | 2,311,383 B | 2,311,383 B | 2,311,383 B | 0 B | 2,311,383 B (0 B) |

Stripping all comments penalized AST minifiers that honor pure annotations by up to 116 KB on `antd`. `unpreserveComments()` produced no output-size difference from the original input for these four minifiers.

### Input baselines and timing

Comments accounted for 5.2 MB (20.1%) of the corpus and 61.1% of `lodash` (544,096 B to 211,709 B after stripping). The reductions were 23.5% for `antd`, 19.7% for `victory`, and 7.8% for `three`. Pre-stripping regular comments lowers `artifact.size`, shifting the README's `Saved %` baseline away from published npm bundles. It also moves comment lexing out of the timed minifier run: pre-stripped `lodash` ran 28-44% faster across `esbuild`, `oxc-minify`, `@swc/core`, and `terser`.

### Simplicity

Safe deletion still needs a real parser to avoid corrupting strings and regexes. It also needs space or newline replacement for block comments: deleting `return/*c*/foo` produces `returnfoo`, and deleting a multiline block comment can break automatic semicolon insertion. Preserving tree shaking requires exceptions for `/*#__PURE__*/`, `/*@__PURE__*/`, and `/*#__NO_SIDE_EFFECTS__*/`. The evaluated stripping approach was roughly 40 lines versus 64 lines for the implementation, a small savings for a different benchmark policy.

## Why `oxc-parser` (evaluated alternatives)

The reported measurements below scanned the same 12 artifacts (25.93 MB, 118,285 comments) on Dec 25, 2026, on macOS arm64 with Node `v26.15.1`. Scans were warmed and single-threaded; the experiment commands and scripts are not recorded here.

| Tool / approach | Version | Unpacked size / dependencies | 12-artifact scan time | Verdict |
| --- | --- | --- | ---: | --- |
| `oxc-parser` (`parseSync`, `rawTransfer: true`) | `0.164.0` | 3,332 KB + approximately 2.4-2.9 MB platform native binding (WASI fallback) | 177.2 ms | Adopted. Fastest, Test262-complete, UTF-16 spans, handles `obj.if(x) / 2 //! ...`, and aligns with `oxc-minify` already in the repo. |
| `oxc-parser` (`parseSync`, JSON fallback) | `0.164.0` | Same | 315.3 ms | Automatic fallback when `rawTransferSupported()` is `false`. |
| `acorn` (`acorn.tokenizer`) | `8.19.2` | 559 KB, 0 dependencies | 372.5 ms | Rejected. Tokenizer-only mode lacks member-expression grammar and mis-lexes `obj.if(x) / 2 //! ...` as a regex literal; full `acorn.parse` took 512.8 ms. |
| `meriyah` (`parseScript`) | `7.4.7` | 1,391 KB, 0 dependencies | 400.5 ms | Rejected. Builds a full AST in JavaScript and is slower than `oxc-parser` in both modes. |
| `strip-comments` | `2.0.1` | 26 KB, 0 dependencies | 4,490.4 ms | Rejected. Regex scanning caused syntax errors in 7 of 12 artifacts: `d3`, `echarts`, `jquery`, `react`, `typescript`, `victory`, and `vue`. |
| Hand-rolled JavaScript lexer (rejected draft) | - | 0 dependencies (474 lines) | 254.5 ms | Rejected. Slower than `oxc-parser` and added roughly 410 lines of custom lexer maintenance. |
| Raw regexes (previous `master`) | - | 0 dependencies | - | Rejected. Missed `//!`, `@preserve`, bare `@license`, `@cc_on`, and `/*@`, and could mutate string and regex literals. |

Other alternatives ruled out: `decomment@0.9.5` depends on ES2017-only `esprima`; `js-tokens@10.0.3` cannot distinguish division from regex literals; `es-module-lexer@3.0.6` does not expose comment spans; and `esbuild` and `@swc/core` transforms reprint the entire file, changing unminified artifact bytes.

## When to re-evaluate

- `oxc-parser` exposes a lexer or comments-only mode that avoids AST construction.
- Benchmark policy intentionally excludes comment stripping from minifier measurements, for example by reporting post-comment baselines separately.
- A new or updated minifier introduces a legal-comment preservation pattern not covered by `unpreserveComments()`.
