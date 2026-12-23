# minification-benchmarks

Decisions about how this project measures minifiers and reports the results.

- [ai-analysis.md](./ai-analysis.md): how the README's AI commentary is generated, which request headers OpenCode Go requires, how its usage limits apply, how CI authenticates to OpenCode, and why the model's choice of champion is not stable.
- [closure-diagnostics.md](./closure-diagnostics.md): why Closure reports original source locations even with output maps disabled, and how to verify that verbose errors reach the benchmark intact.
- [explorer-history.md](./explorer-history.md): why the release chart compares a fixed set of inputs, how to interpret partial results, and how the chart differs from the current standings.
- [readme-charts.md](./readme-charts.md): how the README shows each chart in the reader's GitHub theme, and why `<picture>` and image-URL fragments don't work.
- [readme-last-updated.md](./readme-last-updated.md): how the README's "last updated" line uses `<relative-time>`, and which of its attributes GitHub keeps.
