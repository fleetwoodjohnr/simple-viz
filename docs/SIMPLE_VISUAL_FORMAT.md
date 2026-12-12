# The Simple Visual file (`.svisual`), version 1

> **Retired** (Simple Budget 0.4.0, Simple Viz 0.4.0). The live link replaces it: Simple Viz reads the
> budget itself (docs/SIMPLE_SUITE_LINK.md), and its dashboards are published to Simple Budget as
> definitions, with no data in them. Neither app offers a new `.svisual` link any more. Links made
> before keep working: a chart Simple Budget shows from a file still follows it, a chart published to a
> file is still written whenever its data changes and can be stopped, and each says what replaces it.
> Reading and writing the format will be removed in the next minor release of both apps.

A chart's finished data and how to draw it, written by one app and read by another. Simple Budget
and Simple Viz both read and write it. This lets a chart made in one app appear in the other and stay
up to date: the app that made the chart rewrites the file whenever its data changes, and the app showing
it reads the file again.

The file holds the chart's result: the rows it draws. It never holds a query, a formula, a connection or
the data the result was made from. **It is not encrypted.** Anyone who can read the file can read the
numbers in it.

This text is the same in both apps' repositories (`docs/SIMPLE_VISUAL_FORMAT.md`). So are the sample
files in `tests/fixtures/svisual/`, which both apps' tests read.

## Example

```json
{
  "format": "simple-visual",
  "version": 1,
  "title": "Spending by category",
  "chart": "donut",
  "source": { "app": "Simple Budget", "appVersion": "0.2.0" },
  "updatedAt": "2026-12-11T16:40:00Z",
  "columns": [
    { "name": "Category", "role": "dimension", "type": "text" },
    { "name": "Spending", "role": "measure", "type": "number", "format": "currency", "currency": "USD" }
  ],
  "rows": [["Groceries", 412.35], ["Dining out", 187.5]]
}
```

## Fields

| Field | Required | What it is |
|---|---|---|
| `format` | yes | Always `"simple-visual"`. |
| `version` | yes | `1`. A reader refuses a higher version and says the file was made by a newer version of the other app. |
| `title` | yes | The chart's title, at most 200 characters. It may be empty. |
| `chart` | yes | How to draw it: one of the chart types below. |
| `source` | no | `{ "app", "appVersion" }`: the app that wrote the file. Shown to people; never trusted. |
| `updatedAt` | no | When the data was last written (RFC 3339). |
| `columns` | yes | 1 to 50 columns, in order. Each has the fields below. |
| `rows` | yes | At most 10,000 rows. Each row is an array with exactly one value per column. |

A column:

| Field | Required | What it is |
|---|---|---|
| `name` | yes | 1 to 200 characters, different from every other column's name, ignoring case. |
| `role` | yes | `"dimension"` (categories, dates: what the chart is split by) or `"measure"` (the numbers). |
| `type` | yes | `"text"`, `"number"`, `"date"` (`YYYY-MM-DD`), `"datetime"` (RFC 3339) or `"boolean"`. A measure is always `"number"`. |
| `grain` | no | For a date: `"day"`, `"week"`, `"month"`, `"quarter"` or `"year"`. Each value is the first day of its period. |
| `format` | no | For a number: `"number"` (the default), `"currency"` (in the currency's units, such as dollars, not cents) or `"percent"` (a fraction: `0.25` is 25%). |
| `currency` | no | With `"currency"`: an ISO 4217 code such as `"USD"`. |

A value is `null` or matches its column's type: a string of at most 1,000 characters, a number, or
`true`/`false`. Numbers are ordinary JSON numbers, so `NaN` and infinities can't appear.

Readers ignore fields they don't know. Writers may add new optional fields without changing `version`.
A change that an older reader would draw wrongly needs a new `version`.

## Chart types

The order of the columns says how a chart is drawn. Dimensions come first: the first is the category or
the x axis, and the second splits it into series. The measures follow.

| `chart` | Simple Budget | Simple Viz |
|---|---|---|
| `bar` | Bar | Bar |
| `stacked-bar` | Stacked bar | Bar, stacked |
| `horizontal-bar` | Horizontal bar | Bar, horizontal |
| `line` | Line | Line |
| `area` | Area | Area |
| `pie` | Pie | Pie |
| `donut` | Donut | Pie, as a donut |
| `scatter` | Scatter | Scatter |
| `heatmap` | Heat map | Heat map |
| `treemap` | Treemap | Treemap |
| `sankey` | Sankey | Sankey |
| `waterfall` | Waterfall | Waterfall |
| `calendar` | Calendar | Calendar |
| `kpi` | KPI | KPI card |
| `gauge` | Gauge | Gauge |
| `table` | Table | Table |
| `crosstab` | Pivot table | Crosstab |

A reader draws any other `chart` value as a table. A writer whose chart type has no match here writes
the nearest type, or `table`.

## Limits and safety

A reader:
- refuses files over 5 MB, and anything that breaks a rule above;
- treats every string as text and never as HTML or a formula;
- never follows a path, URL or instruction found in the file.

A writer:
- writes only to a file the person picked in a save dialog on that computer;
- replaces the file whole: it writes a temporary file and renames it over the old one, so a reader never
  sees half a file;
- creates the file readable only by its owner where the system allows it.
