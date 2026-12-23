# Contributing

## Setup

- Use Node.js v26.13.0, as specified in `.nvmrc`, and the pnpm version in the root `package.json` `packageManager` field.
- Run `pnpm install` from the repository root.
- Install PHP and Composer, then run `composer install` in `packages/minifiers` for `tedivm/jshrink`.
- `google-closure-compiler` uses its bundled native binary when available. Install Java 21 only if your platform needs the JAR fallback.
- `@cminify/cminify-linux-x64` runs only on Linux x64.

Run the commands below from the repository root.

## Benchmark

Benchmark one minifier and artifact:

```sh
pnpm bench --minifier esbuild --artifact vue
```

- `--minifier`, `-m`: file or directory name in `packages/minifiers/minifiers/`, without `.ts` (required). For example, `swc` or `jshrink`, not the package name `@swc/core`.
- `--artifact`, `-a`: artifact name (required).
- `--instance`, `-i`: minifier instance name, required when the minifier has multiple instances.
- `--save`, `-s`: save the minified code under `results/<artifact>/<minifier>/`.

Benchmark all artifacts and minifier instances:

```sh
pnpm bench-all
```

- `--artifact`, `-a`: filter artifact names by pattern.
- `--minifier`, `-m`: filter minifier or instance names by pattern.
- `--runs`, `-r`: number of measured runs per benchmark (default: 5).
- `--warmup`, `-w`: number of extra unmeasured runs (default: 0). Each run starts a fresh worker, so these runs do not warm up the next worker's JavaScript engine.
- `--timeout`, `-t`: time limit for each minification in milliseconds (default: 10000). Loading, setup, teardown and validation run outside this limit.
- `--consistent`, `-c`: reuse the entire selection if all inputs match, including cached errors and timeouts. Otherwise, rerun every selected pair on the same runner.
- `--force`, `-f`: rerun every selected pair, even with `--consistent`. Use this to retry cached errors or test a different timeout.
- `--sort`, `-s`: sort the saved data.

`pnpm bench` only prints its result. `pnpm bench-all` writes to `./packages/data/data/data.json`. By default it skips matching successes and retries errors.

Compare minifiers locally without updating saved results:

```sh
pnpm bench-compare --minifiers esbuild,oxc-minify,swc --artifacts react --runs 3
```

`bench-compare` starts a fresh worker per sample by default. Pass `--warm` to reuse one worker per pair and discard the first run. `--warmup N` overrides the number of discarded runs in either mode. Peak RSS includes the Node worker and in-process engine. Node cannot measure the minifier's subprocesses this way, so those tools show `n/a (subprocess)`.

All three commands accept `--help`.

### Check JavaScript semantics

Run `pnpm bench-semantics` to compare each minifier's output with the original behavior of small JavaScript test cases. `FAIL` means the output did not preserve the expected behavior. `PARSE` means the minifier failed to produce code. The matrix lists unavailable tools separately and does not change the saved benchmark results.

```sh
pnpm bench-semantics --minifier esbuild --minifier swc --json
```

## Update the README

```sh
pnpm update-readme
```

This regenerates `README.md` from the saved results and minifier metadata; it does not run benchmarks. To include AI analysis, set `OPENCODE_GO_API_KEY` in `.env` (see `.env.example`). Without the key, the existing AI analysis and system prompt are left unchanged and may describe older results. Do not commit them alongside new results unless you regenerate them.

## Add a minifier

Add a file or directory under `packages/minifiers/minifiers/` that default-exports `createMinifier(packageName, instances)`. The `packageName` argument must be the package name, because it is used to look up metadata. The file or directory name can differ, such as `swc.ts` for `@swc/core`. Add npm dependencies to `packages/minifiers/package.json`. For Composer dependencies, update `packages/minifiers/composer.json` and `composer.lock`; see `tedivm/jshrink` for an example. Add the package name to the minifiers list in `renovate.json`.

## Add an artifact

Add `./packages/artifacts/artifacts/<name>/index.ts` that default-exports `defineArtifact({ package, filePath })`, and a `test.ts` that default-exports a `defineTest` test. Pin the dependency in `./packages/artifacts/package.json`.

- CommonJS and UMD bundles use the default `format: 'cjs'`. Use `format: 'esm'` for a self-contained ES module. Its exports are loaded from a temporary `.mjs` file, so relative imports are not supported.
- For an npm alias, set `package` to the published package name and `packageDirectory` to the alias. See [Vue 3](../packages/artifacts/artifacts/vue3/index.ts).
- Use `run(exports)` for ordinary tests or `runWithDom(exports, container)` if the bundle needs a browser environment during loading or validation. Unmount any app in a `finally` block, as in the [Vue 3 test](../packages/artifacts/artifacts/vue3/test.ts).
