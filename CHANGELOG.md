# Changelog

## 0.4.1 — 2026-12-13

- **Add from Simple Budget.** File → **Add from Simple Budget…** (also **From Simple Budget…** under a dashboard's
  Charts while editing) adds to the project you have open, instead of opening a new one. A Simple Budget dashboard,
  one you made there or one published from here, becomes a new page. One of its charts goes on the dashboard
  you're looking at, with its own accounts, categories and dates. Add it again with other filters to compare, say,
  two accounts side by side. Each add is an independent copy; Undo takes it back. Simple Budget's **Open in Simple
  Viz → Add to the open project** does the same for a whole dashboard. Simple Budget's own dashboards need Simple
  Budget 0.4.1; with 0.4.0 only those published from here are offered.

## 0.4.0 — 2026-12-12

- **Simple Budget, live.** Home and Add → **Simple Budget** connect to Simple Budget on this computer: Simple Budget
  asks you to allow it, then you pick tables (transactions, pending transactions, accounts with posted, available,
  pending and projected balances, categories, budgets, recurring, goals, holdings, net worth and more). Charts follow
  Simple Budget as it changes: after a sync or an edit, only the tables that changed are read again. Locking Simple
  Budget or disconnecting Simple Viz in its settings shows why the data is gone; unlock or choose **Choose tables or
  reconnect…** to get it back. The data stays in memory: never in the project, its cache, a portable copy or a
  `.svisual` file. Protocol: [docs/SIMPLE_SUITE_LINK.md](docs/SIMPLE_SUITE_LINK.md). Needs Simple Budget 0.4.0.

- **Publish to Simple Budget.** A dashboard's Export menu → **Publish to Simple Budget…** sends it, and the
  dashboards it opens, to Simple Budget, which then shows it by itself, live with its data, even without Simple Viz.
  Only the design goes: charts, filters, calculations, parameters, datasets' SQL and the tables they read, never
  rows. What would stop it is listed first (a chart over another source, changed column types). Publishing again
  updates the same dashboard in Simple Budget; if it changed there meanwhile, choose **Overwrite**, **Open theirs** or
  **Publish as a copy**. Options: make it Simple Budget's home page, keep what viewers chose. **Open from Simple
  Budget** (Home, File menu) and Simple Budget's **Edit in Simple Viz** open one back as a project.

- **Dashboard files (.simpleviz).** File → Open opens one, as Simple Budget saves it: bound to the Simple Budget
  profile open on this computer, so it shows that budget's data. Publishing it makes a new dashboard there.

- **`.svisual` files are retired.** Nothing offers a new one: **Chart from Simple Budget (.svisual)** and **Publish for
  Simple Budget…** are gone, and the file dialog no longer lists them. A project that already has one keeps it: the
  source still refreshes, a published chart is still written until **Stop publishing**, and each says what replaces
  it. Reading and writing them will be removed in 0.5.0.

- **One engine with Simple Budget.** Charts, calculations, the SQL gate and the dashboard canvas now come from the
  shared core, simple-viz-to-budget-core 1.0.0 (pinned to its v1.0.0 tag and bundled into the app), which Simple
  Budget uses too: a dashboard computes and draws the same in both apps.

## 0.3.0 — 2026-12-11

- **Charts shared with Simple Budget, both ways.** Add → **Chart from Simple Budget** (also in the File menu and
  command palette) adds a chart Simple Budget published, as a source that refreshes when Simple Budget rewrites it
  and a chart drawn the way the file says. A chart's Export menu → **Publish for Simple Budget** writes its rows to
  a `.svisual` file Simple Budget shows on a dashboard, rewritten after each refresh that changes the data and each
  edit of the chart. Simple Viz writes only to a file picked on this computer; a published file isn't encrypted.
  Format: [docs/SIMPLE_VISUAL_FORMAT.md](docs/SIMPLE_VISUAL_FORMAT.md). Needs Simple Budget 0.2.0.
- Whole-file writes refuse anything already at their temporary name. Build tools: cross-spawn 7.1.2 and
  electron-builder 26.18.1 (npm audit).
- **Save a copy to Simple Vault** (title bar, command palette; File menu on macOS): saves the project, then hands it to Simple Vault,
  which adds it to a vault (unlocking it first if it is locked). The file on disk stays where it is.

## 0.2.0 — 2026-11-11

- **Forecasting.** Damped and multiplicative trends in exponential smoothing; seasonal ARIMA in Analytics, with the orders chosen
  stepwise by AICc and estimated by exact maximum likelihood (checked against statsmodels and R's airline model).
- **Groups and clusters.** Pick marks on a chart and group them; color a scatter plot by k-means cluster.
- **Sets.** Sets computed from a condition or the top N by a measure (after context filters, as in Tableau), and
  combined sets.
- **Models.** Level of detail expressions, table calculations, quick calculations and computed sets work on related
  tables, without double counting.
- **Dashboards.** Tiled layout; tablet and phone layouts; story points that keep their filter choices and clicked marks; the size of a
  chart in a tooltip.
- **Calculations and parameters.** `+` joins text next to calculated fields that return text. Filters can follow a
  parameter (a value, a range's ends, top N); number parameters can have a range, shown as a slider.
  Table calculations computed along several dimensions, restarting every one of them. Show missing values fills
  empty combinations of categories as well as dates.
- **Protected workbooks.** Password-protected Excel workbooks open with their password (kept in the keychain).
- **Messy sheets.** The tables inside a sheet with titles, notes or several tables are found and picked.
- **More sources.** Oracle, Amazon Redshift, ClickHouse, Trino/Presto, Google BigQuery, Snowflake and Databricks (extract;
  Redshift, Snowflake and Databricks are tested against their protocol or documented APIs, not the live services).
- **Athena, Google Sheets, ODBC.** Amazon Athena with an access key; Google Sheets by address (shared by link, or
  with a service account's key); any database with an ODBC driver installed, SAP HANA and Teradata among them
  (their own drivers needed; not tested against those two databases). All extract.
- **Messy sheets.** Headers over two rows (a group above the column names) are read as one name.
- **Reference lines per cell.** A line or band for each category, also on horizontal bars.
- **Maps.** Point maps place cities and postal codes (US, UK, Canada and nine more countries) by name. Custom maps from shapefiles (including UTM and Web Mercator ones), TopoJSON and KML/KMZ files.
  Background map tiles from a tile server you choose (off by default).
- **Chart analytics.** Logarithmic, exponential, power and polynomial trend lines; percentile lines, confidence
  intervals of the mean and quartile reference boxes; one per color if wanted.

## 0.1.0 — 2026-11-09

- **Data.** Excel (xlsx, xlsm), OpenDocument, XML 2003, CSV, TSV, JSON, JSON Lines, Parquet, SQLite and DuckDB files;
  PostgreSQL as a fast local extract or live. Pick sheets, Excel tables, named ranges or cell ranges. Previews of any
  size, column profiles (empty values, distinct values, ranges, duplicates, geographic roles) and type corrections,
  including numbers stored as currency text.
- **SQL on everything.** Every sheet, file and table is queryable by name with DuckDB SQL, joined across sources.
  Editor with tabs, schema-aware completion, live error checking, formatting, parameters, cancel, history, saved
  queries, execution plans, and CSV/Excel/Parquet export. Save a query as a dataset for charts and other queries.
- **Always current.** Sources refresh when the project opens, when a file changes, when you return to the app, or on a
  timer; a failed refresh keeps the last good data, marked stale with the reason.
- **Charts.** Drag fields onto shelves; Simple Viz suggests the chart type. Bar, line, area, combo, pie, scatter,
  histogram, box plot, heat map, treemap, KPI, table and crosstab. Calculated fields with Tableau's syntax and
  semantics: FIXED/INCLUDE/EXCLUDE level of detail, table calculations, quick calculations, `+` joining text; groups and sets
  of a dimension's values (set actions on dashboards); show missing dates (table calculations run over the empty periods); table calculations computed along a chosen
  dimension; another chart in a mark's tooltip, filtered to it. Filters, top N, reference
  and trend lines, number formats; PNG, SVG and CSV export.
- **Dashboards.** Drag charts onto a canvas, resize, align, group, lock; text with live values, filter controls,
  buttons, images. Click a bar to filter the other charts; drill down; go to another dashboard. Saved views (named
  filter choices kept in the project); URL actions open a web page for the clicked mark.
  Stories: dashboards in order with captions, presented point by point.
  Parameters: a number, text, date or yes/no value used in formulas and reference lines, changed with a dashboard
  control or by clicking a mark. Presentation mode. PDF, PNG and web page (HTML) export.
- **Data modeling.** Relate tables by shared fields and chart across them without double-counting (Tableau-style
  relationships, several fact tables, one table in several roles), with calculated fields and top-N filters. Visual transforms — filter, calculate, join, group, pivot, unpivot and more —
  with a live preview and the equivalent SQL. Date tables and hierarchies.
- **More sources.** MySQL and MariaDB (extract or live), SQL Server (extract), files on the web, in Amazon S3 and
  S3-compatible storage or in Azure Blob storage (keys in the keychain), Excel binary `.xlsb` and Excel 97–2003 `.xls` (read natively, no
  conversion), Arrow and Feather files (LZ4/ZSTD), and any XML file (its repeated elements become rows).
- **More charts and maps.** Waterfall, Pareto, funnel, gauge, bullet, radar, sankey, network, sunburst, calendar,
  candlestick, sparklines, Gantt, density, violin, correlation matrix and cohort charts; small multiples (Panels).
  Maps of countries and US states (names or ISO/postal codes, matched whatever the case or accents) and point maps;
  add your own areas from a GeoJSON file, kept in the project. Custom visuals as ECharts JSON with data placeholders
  (no code runs). Histograms and box plots now use every row (they used the first 20,001).
- **Statistics.** An Analytics workspace: descriptive statistics, missing values, correlation, anomalies, t-tests
  (one-sample, Welch, paired), ANOVA, chi-square, Mann–Whitney, Kruskal–Wallis, simple/multiple/polynomial
  regression and logistic regression (text predictors as indicators), exponential-smoothing forecasts (trend and additive or multiplicative season chosen by AICc, prediction
  intervals), k-means clustering (save the clusters as a dataset) and principal components. Each result has a
  chart, a plain-language summary, its assumptions, and the rows used. Validated against SciPy and statsmodels;
  regression on 10 million rows in under 2 seconds. Forecast overlays and standard-deviation bands on charts.
- **Secure by design.** Read-only SQL, locked-down engine, passwords in the system keychain, approval before a project
  reads new sources.
