# minification-benchmarks

Decisions about how this project measures minifiers and reports the results.

- [ai-analysis.md](./ai-analysis.md): how the README's AI commentary is generated, which request headers OpenCode Go requires, how its usage limits apply, how CI authenticates to OpenCode, and why the model's choice of champion is not stable.
- [comment-unpreserving.md](./comment-unpreserving.md): why legal-comment triggers are neutralized instead of stripping comments, and why the project uses `oxc-parser`.
- [readme-charts.md](./readme-charts.md): how the README shows each chart in the reader's GitHub theme, and why `<picture>` and image-URL fragments don't work.
- [readme-last-updated.md](./readme-last-updated.md): how the README's "last updated" line uses `<relative-time>`, and which of its attributes GitHub keeps.
