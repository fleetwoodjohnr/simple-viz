# Simple Visual sample files

The same files are in Simple Budget and Simple Viz (`tests/fixtures/svisual/`). Both apps' tests read
them, so the two readers can't drift apart:

* `ok-*.svisual` must be accepted. `ok-budget` is shaped like Simple Budget's output and `ok-viz` like
  Simple Viz's. `ok-html-text` holds markup and formulas that must be shown as plain text, and an unknown
  chart type that must be drawn as a table.
* `bad-*.svisual` must be refused. Each one breaks one rule of `docs/SIMPLE_VISUAL_FORMAT.md`.

A change here must be made in both repositories.
