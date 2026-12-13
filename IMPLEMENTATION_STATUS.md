# Implementation status

_Last updated: 2026-12-13 · M0–M9 complete (with the limits listed at the end of M9 and in docs/TABLEAU_PARITY.md)
· version 0.3.0 · verified with automated tests on Linux (Fedora 44); CI builds, packages and tests on
Linux, Windows and macOS._

"Done" means implemented **and** covered by a passing automated test. A button existing in the UI does not count.

## Test results (current, Fedora 44)

| Suite | Result |
|---|---|
| `npm run typecheck` | ✅ clean |
| `npm test` (unit) | ✅ 137 tests |
| `npm run test:integration` (real DuckDB, files; PostgreSQL 17 (also through its ODBC driver), MariaDB 11, SQL Server 2022, Oracle 23ai Free, ClickHouse 24.8, Trino 470, the BigQuery emulator, moto, S3Mock, Azurite in podman) | ✅ 137 tests, 2 skipped |
| `npm run e2e:headless` (the real app) | ✅ 48 tests in 25 specs: acceptance (24 steps), a11y (WCAG 2.2 AA, light and dark), analytics, arrow/xls, budget (Simple Budget live: connect, publish, open back, add to the open project, .simpleviz), charts, connectors (ODBC, Google Sheets), dashboards, data, example, layout, maps, model, objects, projects, MySQL, PostgreSQL, remote files, SQL editor, SQL Server, smoke, tiled, visual (.svisual links made before 0.4.0); updater (packaged only). On 2026-12-11 SQL Server timed out once while the machine was busy and passed on rerun |
| `npm run bench` (statistics on 10M rows) | ✅ see M5 |
| Packaged Linux build (`electron-builder --linux dir`) + e2e | ✅ |
| CI: Linux, Windows, macOS (arm64; Intel under Rosetta) build, test, package, test the packaged app; deb/rpm install on Ubuntu 22.04/24.04, Debian 12, Fedora 44; npm audit; CodeQL | ✅ run 43104020100 (commit a83d76c). The M3, M4 and M5 runs had failed (an engine reboot under running queries, a save/recent-files race on Windows, stuck test workers); fixed in 8b8a2c3. The Intel smoke test under Rosetta passed on retry (first-launch translation); its launch wait no longer times out at 30 s |
| PostgreSQL tests on Windows and macOS CI | ⏭ skipped (no podman there); the acceptance test uses a CSV for customers and says so |

## M0 — Scaffold ✅

| Feature | Test |
|---|---|
| Shell from Simple Cell (window, secure IPC, settings, recents, recovery, updater), renamed | e2e `smoke`, unit `updater` |
| Engine in a utility process; renderer ⇄ engine MessagePort | e2e `smoke` (`SELECT 40 + 2` from the page) |
| DuckDB lockdown and SQL gate | integration `sandbox` (19 attacks on the gate, 6 on the lockdown alone) |
| DuckDB extensions bundled per platform, SHA-256 pinned | packaged e2e `postgres` loads the postgres extension |
| Icon and accent in the Simple suite template | `npm run icons` |
| CI on Linux, Windows, macOS; deb/rpm install checks; security job | CI run for commit 9741835 |

## M1 — Data and SQL ✅

### Done

| Feature | Test |
|---|---|
| Excel xlsx/xlsm sheets, typed from every row (dates, numbers, text, booleans) | unit `sheets`, integration `engine` |
| Excel tables, named ranges, `Sheet!A1:D9` ranges; header and blank-row handling | unit `sheets` |
| CSV, TSV, JSON, JSON Lines, Parquet | integration `engine › flat files` |
| SQLite and DuckDB files (DuckDB file not locked while open) | integration `dbfiles` |
| PostgreSQL: extract and live (filters pushed to the server), table list | integration `postgres` |
| Connection dialog, explained errors (wrong password, unreachable host…) | e2e `postgres`, integration `postgres`, unit `sql › errors` |
| Passwords in the OS keychain (session-only without one), never in the project | e2e `postgres` |
| Excel ⨝ PostgreSQL join; derived columns; datasets; lineage | integration `postgres`, `engine` |
| Preview of any size (virtualized, paged from the engine) | e2e `data`, integration `engine › keeps big results` |
| Column profile (empty, distinct, range, duplicates, geographic roles, currency text) and type corrections | unit `sheets › profiling` |
| SQL editor: run statement/selection, cancel, parameters, explained errors, dataset save | e2e `data`, integration `engine` |
| Refresh: on open, changed file, unchanged file (rollback), missing file (last good data), recovery | integration `engine`, `postgres` |
| Reboot while a refresh runs | integration `reboot` |
| Malformed CSV, non-ZIP xlsx, zip bomb | integration `engine › flat files` |
| `.sviz` save/open, recents, schema version and migrations, no credentials | e2e `data`, unit `project` |
| A project from another computer asks before reading its sources (native dialog); refused sources stay unloaded; allowed ones aren't asked again | e2e `projects` |
| Relink: a moved file is reported, and found again from the refresh status | e2e `projects` |
| Crash recovery: unsaved work restored after the app is killed | e2e `projects` |
| Portable copy (File → Save a Portable Copy): each table's cached data inside the `.sviz` as Parquet; on another computer it seeds the cache and stays the last good data until the sources can be read (live tables aren't included) | integration `formats`, e2e `projects` (opened in a fresh profile with the source files deleted) |
| SQL editor: schema completion, formatting, plan, history, saved queries (in the project), CSV and Excel export | e2e `sqleditor` |
| Example project from Home (sales data, five charts, a dashboard with a filter and cross-filtering), a fresh copy in the user's data folder | e2e `example` |
| One database dialog for PostgreSQL, MySQL/MariaDB and SQL Server (switch at the top) | e2e `example` |

## M2 — Charts and calculations ✅

### Done

| Feature | Test |
|---|---|
| Chart → SQL compiler: dimensions, aggregations (sum, average, median, count distinct, percentiles…), date grains | integration `charts` (values against hand-written SQL) |
| Filters: values (include/exclude), ranges, measure (HAVING), top N, context filters | integration `charts`, e2e `charts` |
| Calculated fields: DuckDB SQL + `[Field]`, Tableau `IF … ELSEIF … END`, Tableau function names (ZN, IIF, COUNTD, DATEADD…), `+` joining text | unit `calc`, integration `charts`, e2e `charts` |
| Compute using: a table calculation runs along a chosen dimension of the view, partitioned by the others | integration `charts`, e2e `charts` |
| Viz in tooltip: hovering a mark shows another saved chart filtered to the mark's values (fields the two share) | e2e `charts` |
| Show missing dates: every period of a date axis from the first to the last, empty ones null; table calculations run over them | integration `charts`, e2e `charts` |
| Sets: a dimension's chosen members In, the rest Out (field menu → Create set…); a dashboard set action makes the clicked value the member | unit `calc`, e2e `objects` |
| Groups: a dimension's values combined under names (field menu → Create group…), the rest kept or put in Other; saved as a calculated field | unit `calc`, e2e `charts` |
| Level of detail: FIXED (before dimension filters, after context filters), INCLUDE, EXCLUDE; aggregated over one row per view × LOD combination, as Tableau documents | integration `charts` (5 LOD cases) |
| Table calculations: RUNNING_*, WINDOW_*, RANK*, LOOKUP, INDEX, SIZE, FIRST, LAST, TOTAL; quick calcs (running total, % of total, rank, difference, moving average, year over year) | integration `charts › table calculations` |
| Chart types: bar (grouped, stacked, 100%, horizontal), line, area, combo/dual axis, pie/donut, scatter/bubble, histogram, box plot, heat map, treemap, KPI card, table, crosstab | unit `charts`, e2e `charts` (bar, line, KPI drawn values = SQL) |
| Recommended chart type from the fields | unit `charts`, e2e `charts` |
| Drag and drop onto shelves; the same from each field's menu (keyboard) | e2e `charts` |
| Number formats, reference lines (average, median, min, max), trend line with R² | unit `charts` (option builders), e2e `layout` (average line in the app) |
| Theme-aware charts (CSS tokens), tooltips escape data (no HTML injection) | unit `charts`, e2e `charts` |
| PNG (high resolution) / SVG / CSV export of a chart | e2e `layout` |

### Known limitations

- `+` joins text when the operand next to it is a quoted value, a text field or a text function; next to a calculated field returning text use `||`.
- Densification (Show missing dates) fills a single date axis with a date grain; not number bins or categories.
- Table calculations "compute using" the x-axis dimensions (other dimensions are panes); there is no UI to change it yet.
- Calculated fields can't reference table calculations.

## M3 — Dashboards, refresh, export ✅

### Done

| Feature | Test |
|---|---|
| **Acceptance scenario, all 24 steps** (Excel + PostgreSQL → SQL dataset → charts → dashboard with a region filter → save → workbook changed → reopen with refreshed figures → dark/light → PDF → update check) | e2e `acceptance` |
| Dashboard canvas: add from the palette (free spot), drag charts in, move, resize (8 handles), 8 px grid snap, undo/redo | e2e `dashboards` |
| Align, distribute, group, lock, duplicate, delete; keyboard nudging | unit `charts › dashboard layout`, e2e `layout` |
| Layout containers (row/column), text with live values (`{region}`), images, shapes, buttons (reset, refresh, go to dashboard, present) | unit `dynamic titles`, e2e `dashboards` (dynamic text), e2e `objects` (embedded image, shape, row layout arranging its items, reset button); refresh/go-to/present buttons manual |
| Filter controls (list, dropdown, search, number range, date range) affecting every chart with the field | e2e `acceptance` |
| Cross-filtering by clicking marks, highlight actions, drill-through (go to dashboard with the selection), reset | unit `dashboard filtering`, e2e `dashboards` |
| Drill-down through a field path (categories or date grains), drill up | e2e `dashboards` |
| Stories: dashboards in order with captions (add, reorder, remove points), presented full screen with ← → | unit `project`, e2e `example` |
| Saved views: the filter controls' choices kept under a name in the project, applied from the Views menu | e2e `objects` |
| Parameters: created and edited in the chart builder; used in formulas (`[Parameters].[Name]`, `$Name`), as a reference line, through a dashboard control, and set by a parameter action | unit `parameters`, integration `charts`, e2e `objects` |
| URL actions: a click on a mark opens a web or email address filled with its values (other schemes refused) | unit `URL actions`, e2e `objects` |
| Sizes (desktop, laptop, tablet, phone, A4, Letter), fit-to-window, presentation mode with tabs | e2e `layout` (size preset keeps tiles inside, presentation and Escape), e2e `objects` (fit to window vs fixed size) |
| Refresh on open, on file change, on focus, on a timer, per source; per-dashboard timer; status and stale badges; last good data kept | integration `engine`, `postgres`; e2e `acceptance` |
| Password asked again when the keychain can't keep it or the server refuses it | e2e `acceptance` (CI has no keychain) |
| PDF export (exact page size, charts as images), PNG export, HTML export (one self-contained page: styles inline, charts as images, no scripts) | e2e `acceptance` (PDF, text checked with pdftotext), e2e `dashboards` (PNG), e2e `objects` (HTML) |

### Known limitations

- PNG export captures the dashboard as shown on screen (scaled to fit); PDF is at full size.

## M4 — Data modeling and transforms ✅

### Done

| Feature | Test |
|---|---|
| Models: tables related by fields (logical layer); charts over a model use fields of every table | integration `model`, e2e `model` |
| No duplicated measures: each measure is counted once per combination of dimension values it relates to (fan-out safe); two fact tables sharing dimensions; coarser tables not multiplied; unmatched rows in a Null group | integration `model` (5 cases against known answers) |
| Calculated fields on models: row-level on one table (dimension, measure or filter); aggregates of several tables, each at its own table, combined per mark | integration `model`, e2e `model` |
| On models: FIXED / INCLUDE / EXCLUDE level of detail (FIXED row by row as a field of its dimensions' table; aggregated over one row per view × LOD combination; unmatched rows in the Null group), table calculations, quick calculations, and computed sets (top N, conditions) — each a sub-question to the same planner, so measures stay undoubled | integration `model` (hand-computed values on the fixture model, filters included), e2e `model` (an LOD against SQL) |
| Role-playing tables: one table added to a model several times under role names (origin and destination regions) | integration `model`, e2e `model` |
| Top N filters on models: the values with the highest or lowest measure of any related table, after the other filters, without duplication | integration `model` |
| Relationship canvas: draggable table cards, relationship lines, suggestions (same-named keys, `id` ↔ `table_id`), loop and unrelated-table warnings | integration `model`, e2e `model` |
| Relationship preview: cardinality (one/many on each side) and matched rows | e2e `model` |
| Visual transforms: keep columns, rename, filter, calculated column, change type, fill empty, clean text, split, remove duplicates, sort, group and summarize, join, append (union), pivot, unpivot, custom SQL — each step previewed | integration `transform`, e2e `model` |
| Steps ⇄ SQL: the SQL view shows the generated SQL; "Edit as SQL" converts, and undo brings the steps back | e2e `model` |
| Date table (one row per day with year, quarter, month, week, weekday) | integration `transform` |
| Hierarchies: save a drill path, reuse it on any chart of the same data | e2e `layout` |

### Known limitations

- On models, a row-level calculated field reads one table (as in Tableau); level of detail expressions and table calculations are not available on models yet.
- A model can't contain the same table twice (role-playing dimensions); loops are reported, not resolved.
- Transform steps are applied in the order listed; reordering a step doesn't rewrite the steps after it.

## M5 — Statistics and forecasting ✅

Reference values come from SciPy 1.18 and statsmodels 0.15 (`scripts/stats-ref.py` → `tests/fixtures/stats-ref.json`,
committed), on a 500-row fixture with known structure and a 60-month seasonal series.

### Done

| Feature | Test |
|---|---|
| Analytics workspace: pick an analysis, data and variables; result tables, chart, plain-language summary, assumptions, rows used and left out; CSV export | e2e `analytics` |
| Descriptive statistics (mean with CI, median, mode, sd, variance, percentiles, bias-corrected skewness and excess kurtosis, IQR outliers, histogram with normal curve) | integration `stats` vs SciPy; e2e `analytics` vs SQL |
| Missing values per column | integration `stats` |
| Pearson correlation matrix with p-values and covariances | integration `stats` vs SciPy |
| t-tests: one-sample, Welch two-sample (with Cohen's d), paired | integration `stats` vs SciPy |
| One-way ANOVA (with η²) | integration `stats` vs SciPy |
| Chi-square test of independence (with Cramér's V, small-expected-count warning) | integration `stats` vs SciPy |
| Mann–Whitney U (tie and continuity corrections) and Kruskal–Wallis | integration `stats` vs SciPy |
| Linear regression — simple, multiple, polynomial; text predictors as indicators (first value the reference) — from sufficient statistics over every row: coefficients, SE, t, p, CI, R², adjusted R², F, residual quantiles and plot; listwise deletion reported | integration `stats` vs statsmodels; e2e `analytics` vs DuckDB `regr_*` |
| Logistic regression (IRLS on a reproducible sample of up to 100,000 rows): coefficients, SE, odds ratios, McFadden R², likelihood-ratio test, accuracy | integration `stats` vs statsmodels |
| Forecasting: exponential smoothing (level; plain, damped or multiplicative trend; additive or multiplicative season; intervals simulated for the multiplicative ones) with the model chosen by AICc and prediction intervals; missing periods filled | integration `stats` (recursion and forecasts equal statsmodels to 1e-9 for given parameters, damped and multiplicative trends included; fitted SSE within 5% of statsmodels' optimum); e2e `analytics` |
| Seasonal ARIMA(p,d,q)(P,D,Q)m in Analytics: d by KPSS tests, D by seasonal strength, orders stepwise by AICc (Hyndman–Khandakar; p, q ≤ 3, P, Q ≤ 1), exact likelihood by Kalman filter, stationary/invertible parameters, mean or drift when d + D ≤ 1, intervals from ψ weights | integration `stats` (likelihood equals SARIMAX to 1e-9, forecasts to 1e-6, intervals to 1e-3; ML fits at least as good as statsmodels'; the logged airline series gets ARIMA(0,1,1)(0,1,1)[12] with statsmodels' estimates; KPSS equals statsmodels), e2e `analytics` |
| K-means (standardized, k-means++ seeded, best of 5; k chosen by Calinski–Harabasz); save clusters as a dataset that labels every row | integration `stats`, e2e `analytics` |
| Principal components (correlation matrix, eigenvalues, loadings, Kaiser's rule) | integration `stats` vs NumPy |
| Anomalies by z-score or IQR, with the most extreme rows | integration `stats` |
| Chart overlays: forecast on line/area charts over a date axis (dashed, with its interval); ±1 SD band; existing average/median/min/max/trend lines | unit `charts`, e2e `analytics` |
| Trend models on charts (linear, logarithmic, exponential, power, polynomial of degree 2–8, with R²; exponential and power fitted on ln y as Tableau does); percentile lines, the 95% confidence interval of the mean, quartile reference boxes with whiskers; medians interpolated | unit `charts` (fits equal numpy.polyfit to 1e-9, percentiles equal numpy, the interval equals SciPy's t interval), e2e `maps` |
| 10 million rows: describe 2.7 s, regression 1.7 s, logistic 1.8 s; extract 1.1 s (AMD Ryzen 3 3200U × 4, 13.6 GB, Fedora 44; 484 MB RSS) | `npm run bench` (asserts the known coefficients are recovered) |

### Known limitations

- ARIMA is not implemented; multiplicative seasonality and damped trends aren't either (additive exponential smoothing only).
- Logistic regression, k-means and the residual plot use a reproducible sample (100,000 / 20,000 / 2,000 rows); the
  workspace says so in the assumptions.
- Forecast overlays need regular periods: a chart with a missing month, or sorted by value, draws no forecast.
- Statistics run on a dataset or table, not on a model.

## M6 — More chart types and maps ✅

### Done

| Feature | Test |
|---|---|
| Waterfall (running total and total bar), Pareto (sorted, cumulative %), funnel, gauge (scale), bullet (actual vs target) | unit `charts-more`; e2e `maps` (waterfall, Pareto, funnel, gauge = total profit) |
| Radar, sankey (flows between consecutive fields), network, sunburst | unit `charts-more`; e2e `maps` (radar, sunburst, sankey total = revenue) |
| Calendar heat map, candlestick (open/close/low/high), sparklines, Gantt (start/end dates per task) | unit `charts-more`; e2e `maps` (calendar) |
| Density and violin: binned in SQL over every row, Gaussian kernel (Silverman bandwidth) | unit (density integrates to 1), integration `charts` (bins = rows per group), e2e `maps` (violin) |
| Correlation matrix (SQL `corr()` over every row) and cohort retention (first period per entity, periods since) | integration `charts` (vs hand-written SQL), e2e `maps` (correlation = SQL) |
| Small multiples: Panels shelf, one panel per value (up to 24), shared value scale | unit `charts-more`, e2e `maps` |
| Maps: world countries and US states (Natural Earth 1:110m, public domain), matched by name, ISO 3166 alpha-2/3 or postal code, case- and accent-insensitive; automatic map choice; values not on the map listed | unit `charts-more`, e2e `maps` (6 states = totals) |
| Point maps (longitude/latitude, size, color) | unit `charts-more` |
| Custom maps from GeoJSON: checked (areas only, a naming property), kept in the project (portable), 25 MB limit | unit `charts-more`, e2e `maps` |
| Custom visuals: an ECharts option as JSON with `$categories`, `$values`, `$series`, `$items`, `$rows` placeholders; no code is evaluated, prototype keys dropped, tooltips forced to plain text | unit `charts-more`, e2e `maps` |
| A chart that can't be drawn shows why instead of taking the window down | e2e `maps` (map chosen before its data arrives) |
| Fix: histograms and box plots aggregated only the first 20,001 rows (the mark limit sat inside their query) | integration `charts` |
| Fix: ±1 SD bands (M5) didn't draw in the app (ECharts' markArea wasn't registered) | e2e `maps` |

### Known limitations

- Maps: no tile/basemap providers (offline-first and the content security policy); only the two bundled maps plus
  your own GeoJSON. Areas aren't matched across maps (a US state value on the world map is listed as not found).
- Point maps need longitude and latitude columns (no geocoding of addresses or place names).
- Gantt uses the dates' grain as chosen on the shelf; set it to "exact" for day precision.
- Small multiples apply to bar, line and area charts; dual axes are turned off in panels.
- Charts over a model don't use the wrapped queries (density, correlation, cohort) without the mark limit yet.

## M7 — More connectors ✅

Details per source, and what isn't supported (with reasons): [docs/CONNECTORS.md](docs/CONNECTORS.md).

### Done

| Feature | Test |
|---|---|
| MySQL / MariaDB, extract or live (bundled mysql extension, read-only attach, keychain password, SSL mode) | integration `mysql`, e2e `mysql` (MariaDB 11 in podman) |
| SQL Server / Azure SQL, extract (tedious, read-only intent, TLS from the SSL setting); typed columns incl. nullable ones | integration `sqlserver`, e2e `sqlserver` (SQL Server 2022 in podman, x64) |
| Files on the web (HTTP/S, optional bearer token), in Amazon S3 and S3-compatible storage (region, endpoint, path style, keys in the keychain), in Azure Blob (connection string); any format incl. spreadsheets; only each source's exact address is readable | integration `remote` (local server, S3Mock, Azurite), e2e `remote` |
| Excel 97–2003 `.xls`, read natively (BIFF8 in the sheet core: shared strings across records, RK/MULRK, cached formula results, 1900/1904 dates, hidden sheets); encrypted and Excel 95 files refused with a reason | unit `xls` (cell by cell against xlrd; hand-made records), integration `formats`, e2e `arrow` |
| Excel binary `.xlsb`, read natively (BIFF12 records: shared strings, numbers, booleans, errors, cached formula results, number formats so dates are dates, 1904 dates, hidden sheets; the macro part is never read) | unit `xlsb` (Excel-made files against pyxlsb), integration `formats` |
| Arrow IPC / Feather v2, uncompressed, LZ4 or ZSTD | unit `arrow` (pyarrow files), integration `formats`, e2e `arrow` |
| Any XML file: the repeated element is a row, attributes/children/nested leaves are typed columns; no entity expansion | unit `xmlrows`, integration `formats` |
| OpenDocument and Excel XML 2003 readers covered here too (they were only tested in Simple Cell) | unit `sheet-formats` |
| Fix: DuckDB's secret store initialised lazily after lockdown and was refused (remote credentials failed); now in memory, initialised before lockdown, persistent secrets off | integration `remote` |

### Known limitations

- Excel 95 `.xls`, password-protected .xls and Excel 2007 workbooks, JDBC: not supported (reasons in
  docs/CONNECTORS.md).
- SQL Server, Oracle, Redshift, ClickHouse, Trino, BigQuery, Snowflake, Databricks, Athena and ODBC sources are extract
  only. What each is tested against (the database itself, an emulator, or a local server answering as its documented
  API does) is listed per connector in docs/CONNECTORS.md. Databricks tables are read inline (up to 25 MB each).
  S3-compatible services other than the S3 emulator (MinIO, R2, GCS) use the same code but weren't tested against the
  services themselves.
- SQL Server, MySQL, Oracle, ClickHouse, Trino, BigQuery (emulator), Athena (moto), ODBC, S3 and Azure tests run where podman is available (Linux CI); they are skipped on Windows and macOS
  CI and say so.
- The bundled extensions add about 115 MB (uncompressed, Linux x64) for MySQL, web/S3, Azure and ODBC.

## M8 — Hardening, documentation, release ✅

Performance benchmarks (docs/PERFORMANCE_BENCHMARKS.md), the WCAG 2.2 AA audit, reduced motion, patterns as well as
colors, charts as tables, the example project, portable copies, and every document listed in the README are in the
sections above with their tests. CI builds, tests and packages on Linux, Windows and macOS; a `v*` tag drafts a GitHub
release with the installers, which is published only by hand.

## M9 — Tableau parity ✅

Done (rows in the sections above): `+` joining text, groups, sets and set actions, densification of date axes
(Show missing dates), compute using a chosen dimension, parameters (controls, reference lines, actions), URL actions,
saved views, stories, HTML export, calculated fields, top-N filters and role-playing tables on models, text predictors
in regression, multiplicative seasonality, `.xlsb` files.

Also done: viz in tooltip.

Also done: password-protected workbooks (Excel 2010+ Agile Encryption; the password asked for in the sheet list, kept in the keychain, checked against the file's verifier, decrypted in memory) — unit `decrypt` (decrypts msoffcrypto-tool's encryption to the original bytes), integration `formats`, e2e `arrow`.

Also done: tables found inside messy sheets (Data Interpreter): titles and notes left out, several tables per sheet (one above another or side by side), headers found, offered and picked in the sheet list as cell ranges — unit `sheets`, e2e `arrow` (`messy.xlsx`).

Also done: groups from marks picked on the chart (they take the field's place) — e2e `charts`; clusters on scatter plots (k-means on the marks' values, k by Calinski–Harabasz or chosen) — unit `charts-more`, e2e `analytics`; multiplicative trends in forecasts (rows above).

Also done: reference lines, bands and trends over every mark of a pane (they used only the first color's values) or one per color in its color — unit `charts`, e2e `maps`.

Also done: show missing values for value combinations too (every combination of the axes', colors' and panels' values) — integration `charts`, e2e `charts`.

Also done: "compute using" several dimensions in a chosen order, restarting every one of them (datasets and models) — integration `charts`, e2e `charts`.

Also done: `+` joins text next to calculated fields that return text — unit `calc`; filters bound to parameters (a value, a range's ends, top N; on datasets and models, where parameter filters had been ignored) and number parameters with a range (clamped, stepped, a slider on dashboards) — unit `charts`, integration `charts`, `model`, e2e `objects`.

Also done: Oracle (node-oracledb thin mode, read-only transaction, dates formatted by the server), extract only — integration `warehouses` (Oracle Database 23ai Free in podman).

Also done: Amazon Redshift (node-postgres, read-only transaction, server-side cursor), extract only — integration `postgres` (the reader against PostgreSQL 17).

Also done: Snowflake (SQL API v2, key-pair JWT or OAuth) and Databricks (SQL Statement Execution API, token), extract only — integration `cloud-apis` (local stand-ins for the documented APIs: sign-in, still-running statements, partitions/chunks, value formats), e2e `example` (the dialog's fields for every database type).

Also done: Google BigQuery (REST API, service-account key or access token, read-only scope), extract only — integration `warehouses` (the BigQuery emulator: types, paging, a join with Excel, table lists; JWT sign-in against a local token server).

Also done: ClickHouse (HTTP interface, `readonly=1`) and Trino/Presto (REST protocol) sources, extract only, in the connection dialog — integration `warehouses` (real ClickHouse 24.8 and Trino 470 containers: types, a join with Excel, refresh, table lists, a wrong password).

Also done: postal codes of 12 more countries on point maps (GeoNames, CC BY 4.0, SHA-256 pinned; UK outward codes and Canadian FSAs by their form, others with their country as a field or after a comma) — unit `charts-more`.

Also done: background map tiles under point and filled maps from a tile server set in Settings (off by default; fetched by the main process with the address, coordinates, type and size checked; Web Mercator; redrawn on pan and zoom; the provider's credit shown) — unit `charts-more` (projection, tiles of a view, addresses), e2e `maps` (a local tile server; an invalid address refused).

Also done: custom maps from shapefiles (polygons with holes and parts, .dbf attributes in UTF-8 or Windows-1252, zipped or picked together; Web Mercator and Transverse Mercator/UTM converted to longitude/latitude, other projections refused), TopoJSON and KML/KMZ (placemark polygons, ExtendedData) — unit `spatial` (files written by pyshp, projected by pyproj — converted back to within 1e-7°; `scripts/spatial-ref.py`), e2e `maps`.

Also done: point maps placed by name — cities from Natural Earth's populated places (the most populous of a name unless qualified by state, province or country) and US ZIP codes from the Census Bureau's 2020 gazetteer, both public domain, pinned by SHA-256 in `npm run geo`, loaded on first use; unknown values counted on the map — unit `charts-more`, e2e `maps`.

Also done: tiled dashboards and tablet/phone layouts — unit `charts` (tiling fills without overlap and keeps proportions; device edits written back; layout by width), e2e `tiled`; story points keeping their filter choices and clicked marks — unit `project`, e2e `example`; viz-in-tooltip size and filter field — e2e `charts`; LOD, table calculations and computed sets on models (row above).

Also done: computed sets (a condition such as `SUM([revenue]) > 1000`, or the top/bottom N by a measure), computed after context filters and before dimension filters as in Tableau, and combined sets (either, both, first only) — integration `charts` (against hand-written SQL, through the SQL gate), e2e `objects`. Trend models, reference distributions and boxes; damped trends and ARIMA (rows above).

Also done: headers over two rows in a sheet (a group above the column names) read as one name — unit `sheets`. Reference lines and bands per cell (each category, across its band), following horizontal bars — unit `charts`, e2e `maps`.

Also done: Amazon Athena (its API, requests signed with Signature Version 4; workgroup and results location), extract only — integration `cloud-apis` (the signer against AWS's two published examples; a local stand-in for the documented API: queued and running queries, result pages, value formats, a failed query, a refused key) and `warehouses` (moto 5.1.4 in podman, which verifies every request's signature). Not Athena itself.

Also done: any database with an ODBC driver (a DSN or a connection string), read by DuckDB's odbc_scanner in an instance of its own so that no ODBC function exists for user SQL; connection strings in projects checked (no password, no file data source, no driver given as a file) — integration `odbc`, e2e `connectors` (PostgreSQL 17 through psqlodbc and unixODBC: table list, extract equal to the direct one, wrong password, missing table). SAP HANA and Teradata use the same path with their vendors' drivers: only their connection strings and the “no driver installed” message are tested, **not the databases** (their drivers can't be installed in the tests).

Also done: Google Sheets by address (Google's xlsx export; shared by link, or private with a service account's key and a read-only Drive token) — integration `cloud-apis`, e2e `connectors` (a local stand-in for Google's export and token endpoints, not Google itself).

Not yet (each with its reason):
- Excel 95 (BIFF5) workbooks and password-protected .xls / Excel 2007 workbooks: older formats and encryption that
  couldn't be checked against independently written files here. Save as .xlsx.
- SQL Server live mode: DuckDB itself can't attach SQL Server. The only way is a third-party community extension
  (not signed by DuckDB, missing on two of the six platforms, and adding functions user SQL could call), which the
  engine's rule of loading only pinned core extensions excludes. Extract works.
- JDBC (needs a Java runtime; ODBC reaches the same databases). Interactive Google or AWS sign-in (OAuth, SSO,
  session tokens): needs an application registered with each provider.
- SAP HANA and Teradata are untested against the real databases (see above).
- The phone layout isn't picked automatically (the window is at least 960 px wide, so it is shown by choosing it).
- Snowflake, Databricks, Athena, Google Sheets and Redshift are tested against stand-ins for their documented APIs or
  protocol, BigQuery against its emulator — not the live services.
- Signed installers: code signing needs certificates (see docs/BUILD_AND_RELEASE.md).
