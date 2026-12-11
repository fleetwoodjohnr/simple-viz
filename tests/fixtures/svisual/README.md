# Simple Visual sample files

The same files are in Simple Budget and Simple Viz (`tests/fixtures/svisual/`). Both apps' tests read
them, so the two readers can't drift apart:

* `ok-*.svisual` must be accepted. `ok-budget` is exactly what Simple Budget's writer makes, and
  `ok-viz-published` exactly what Simple Viz's makes (each app's tests check its writer against its own
  file and its readers against the other's). `ok-viz` is a hand-written Simple Viz file with unknown fields. `ok-html-text` holds markup and formulas that must be shown as plain text, and an unknown
  chart type that must be drawn as a table.
* `bad-*.svisual` must be refused. Each one breaks one rule of `docs/SIMPLE_VISUAL_FORMAT.md`.

A change here must be made in both repositories.
