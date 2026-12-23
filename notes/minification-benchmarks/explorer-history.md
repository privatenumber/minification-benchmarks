# Comparing minifier releases in the explorer

The [explorer](../../packages/site/src/App.vue) uses the selected format for the current standings, Pareto plot, and failure matrix. Its [release chart](../../packages/site/src/components/HistoryChart.vue) has a separate selector. A user can compare releases on the same inputs even when today's benchmark adds or removes an artifact.

## Why the baseline stays fixed

The [first snapshot](https://github.com/privatenumber/minification-benchmarks/blob/f171502f14ea5e6fcabe855952d5e239a9b74816/packages/data/data/data.json#L2-L1509) contains 12 CJS artifacts. The [data builder](../../packages/site/scripts/build-data.ts) keeps those names fixed. Using the current artifact count instead would hide every complete historical result after adding four ESM inputs. Summing whichever inputs succeeded would make a tool look smaller or faster when it failed an input.

The [chart](../../packages/site/src/utils/history.ts) only plots byte and time totals for complete runs. The gzip ratio can include partial runs because its denominator is the original gzip size of exactly the inputs that passed, from the same snapshot. A change in artifact version can still affect the results. Select one artifact to check its version alongside the minifier version. These [history tests](../../packages/site/tests/specs/history.ts) cover new inputs, version changes, partial results, and shallow checkouts.

### Checking the comparison set

On 2026-12-24, with Node.js v26.15.1 on macOS arm64, the full history through data commit `141209bf2ccc8a146265f8b7e4b2f2104b063e6b` contained 346 benchmark commits. Run this from the repository root after installing dependencies:

```sh
node --input-type=module -e '
import { buildSiteData } from "./packages/site/scripts/build-data.ts";
const { history, historyMeta } = await buildSiteData();
const points = Object.values(history).flat();
console.log(historyMeta.commitsAnalyzed, historyMeta.rawPoints, points.length,
  points.filter(point => point.passed === 12).length,
  points.filter(point => point.passed === 16).length);
'
```

```text
346 4077 499 336 0
```

The first three counts are commits, minifier snapshots, and retained points after deduplication. The last two counts compare 12 versus 16 required passes. The counts change as commits accumulate, so the tests check the structure and average size of points instead of capping the entire file. The initial page loads only the baseline; Vite loads individual histories on demand. A shallow checkout can verify the build but cannot reproduce historical comparisons.
