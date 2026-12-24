# Closure compiler diagnostics

`Originally at:` in a Closure error does not mean the benchmark requested a source map. The [Closure wrapper](../../packages/minifiers/minifiers/google-closure-compiler.ts) passes `--apply_input_source_maps=false` and `--parse_inline_source_maps=false`. [Closure v20251216 defines those options](https://github.com/google/closure-compiler/blob/v20251216/src/com/google/javascript/jscomp/CommandLineRunner.java#L421-L438) for mapping **output** and parsing **inline** maps, respectively. Neither turns off external map lookup for diagnostics.

The `ethers@6.18.0` bundle ends with `//# sourceMappingURL=ethers.js.map`. Closure [resolves map annotations by default](https://github.com/google/closure-compiler/blob/v20251216/src/com/google/javascript/jscomp/CompilerOptions.java#L1081-L1091). Its [message formatter](https://github.com/google/closure-compiler/blob/v20251216/src/com/google/javascript/jscomp/LightweightMessageFormatter.java#L100-L117) calls `getSourceMapping` to print the original location. The native CLI rejects `--resolve_source_map_annotations=false` as an invalid option. Use the same input as other minifiers rather than editing the source for Closure.

## Checking the failure path

Verified 2026-12-24 with Node v26.15.1 on macOS arm64 and the bundled native `google-closure-compiler@20251216.0.0`:

```sh
pnpm bench -m google-closure-compiler -a ethers
```

The command exits with status 1. Its stderr is a JSON object with `error.stage` set to `minification`. The diagnostic starts with the compiler command, identifies `ethers/lib.esm/utils/events.js:23:4` and `JSC_UNSUPPORTED_LANGUAGE_FEATURE` for private class properties, and ends with `1101 error(s), 0 warning(s)`. The exact byte count depends on paths. The [wrapper test](../../packages/minifiers/tests/specs/parity.ts) checks that long diagnostics keep both ends within 4 KiB. The [benchmark test](../../packages/bench/tests/specs/benchmark.ts) checks that the JSON still parses and the stack does not repeat the same diagnostic. Check both boundaries when changing compiler versions or error formatting.
