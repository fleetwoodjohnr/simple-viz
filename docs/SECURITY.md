# Security

Simple Viz reads business data. The threat it is built against: **a project file (or SQL pasted from somewhere) that
tries to read, change or send data the user did not intend.** Opening a `.sviz` file runs its SQL (datasets refresh on
open), so project SQL is treated as untrusted.

## Layers

1. **Window isolation** (from the Simple suite): `contextIsolation`, `sandbox`, no `nodeIntegration`, no navigation, no
   new windows, permissions limited to clipboard/fonts/fullscreen, and a strict Content-Security-Policy with no
   `unsafe-eval` and no network (`connect-src 'self'`). Every end-to-end test fails on a CSP violation.
2. **Source approval.** The engine reads only files and servers the user approved: picked in a dialog, dropped on the
   window, or listed in a native "Allow this project to read these data sources?" prompt (main process, not the page)
   when a project names sources this computer has not approved. Database servers and web/cloud addresses count as
   approved once the user connected to them in a connection dialog; an address is approved together with its storage
   endpoint and key id, so a project can't point approved credentials at another server.
3. **DuckDB lockdown** (`src/engine/engine.ts`, `boot`). Before any user SQL runs, the engine: loads its bundled
   extensions from disk with automatic installing and loading off; turns persistent secrets off (DuckDB's own secret
   folder is never read); attaches the cache and the project's databases (PostgreSQL and MySQL `READ_ONLY`, so the
   server refuses writes); creates the credentials of web and cloud files as temporary secrets scoped to their exact
   address; then sets `allowed_paths` (the project's files and the exact addresses of its remote files),
   `allowed_directories` (the cache), `enable_external_access = false` and `lock_configuration = true`. After that,
   DuckDB itself refuses to read or write any other file, load extensions, attach databases or change settings.
   Adding a source starts a new engine instance.
4. **The SQL gate** (`Engine.gate`, `sql/ast.ts` in the shared core, simple-viz-to-budget-core). Every user and project SQL string — editor queries, dataset
   definitions, chart queries — must be exactly one statement of type SELECT, and its syntax tree (DuckDB's
   `json_serialize_sql`) may reference only the project's own relations and CTEs, and only the table functions `range`,
   `generate_series` and `unnest`. File paths in `FROM`, `read_csv()`, `query()`, `postgres_scan()`, `duckdb_*()`,
   `information_schema` and the cache are refused. The gate fails closed.
   SQL Server isn't attached to DuckDB: refreshes read it with its own driver (tedious, read-only intent), which only
   ever sends `SELECT * FROM [schema].[table]` and a catalog query — user SQL never reaches it.
5. **No write path.** Simple Viz never writes to a data source. Exports are written by DuckDB into the cache's staging
   folder, then moved by main to the path the user chose in a save dialog.

`tests/integration/sandbox.test.ts` tries each attack against the gate, and again against the lockdown alone (gate
bypassed): reading `/etc/passwd`-style files, writing files, loading extensions, changing settings, attaching
databases, reading the cache, `postgres_scan` with an arbitrary server, two statements in one.

## Simple Budget

Simple Budget is a live source over the Simple Suite link ([SIMPLE_SUITE_LINK.md](SIMPLE_SUITE_LINK.md)): a local
socket (a named pipe on Windows) only this user can open, found through a discovery file in a private folder.

- **Pairing is Simple Budget's decision.** Simple Budget asks the person, in its own window, before Simple Viz reads
  anything. The token it hands back is kept like a database password (Credentials, below), one per Simple Budget
  profile, and deleted when Simple Budget refuses it or says it was revoked. A project names only the profile and the
  tables it reads, never a token.
- **Read only.** Simple Viz asks for tables by name (checked: lowercase letters, digits and underscores) and receives
  rows; nothing it sends is SQL, and Simple Budget answers from its own list of tables. Simple Viz never receives bank
  passwords, Plaid keys or any other secret.
- **In memory only.** The engine keeps Simple Budget's tables in an in-memory catalog (`budget`) attached before the
  lockdown: never in the cache file, a portable copy, a recovery file or a `.svisual` file (Simple Viz won't write
  one for a project that reads Simple Budget). DuckDB spills to its temporary folder only past its memory limit,
  far beyond a budget's size. Rows are checked again in the engine: names, types, row widths; money arrives as whole
  cents and becomes an exact `DECIMAL(18,2)`.
- **Locking Simple Budget, switching its profile or disconnecting Simple Viz** in its settings ends the connection at
  once; Simple Viz shows why and keeps nothing.
- **Publishing a dashboard** (the `dashboards` scope, asked for at pairing) sends a dashboard package: its design and
  the SQL of its datasets, never rows, file paths, sources other than Simple Budget or tokens
  (`src/core/project/budget-package.ts`). Simple Budget checks it again in full before keeping it, and runs it in its
  own locked-down engine. **Open from Simple Budget** and `--budget-dashboard=<id>` (one argument, so an id can't
  pass for an option; ids start with a letter or digit) read a package back; it becomes a project like any other,
  reading the same profile. **Add from Simple Budget** and `--budget-add=<id>` (the same check) read one the same
  way, or one of Simple Budget's own dashboards (`dashboards.native`, `dashboards.convert`), into the open project.
  The filters sent with a chart are checked for shape and size here and again, by value, in Simple Budget.

`tests/integration/budget.test.ts` checks the engine side (exact money, refused names and values, nothing in the
cache or a package); `tests/e2e/budget.spec.ts` drives the whole path against a stand-in that speaks Simple Budget's
side of the link, including locking and revoking, publishing, conflicts and opening a dashboard back, and searches
every file Simple Viz wrote, and every package it published, for a merchant name.

## ODBC

ODBC drivers are native libraries from other vendors, and DuckDB's ODBC extension adds SQL functions that open
connections. Neither is ever present in the engine that runs user SQL: a table is read in a separate DuckDB instance
that exists for that one read, sends only a catalog query or `SELECT *` of the chosen table, and hands the rows over
as a Parquet file in the cache's tmp folder (removed afterwards). The integration test `odbc` checks that
`odbc_connect` doesn't exist for user SQL. A connection string stored in a project is checked before use: no password,
no file data source (`FILEDSN`, `SAVEFILE`), and a `Driver=` that names an installed driver, never a file. The
password is added from the keychain when connecting and removed from any error message. Like every source of a project
from elsewhere, an ODBC source asks before its first connection. What an installed driver does once loaded is the
driver's business: install drivers only from their vendors.

## Credentials

Database passwords, S3 and Athena secret keys, Google service-account keys, Azure connection strings and web access tokens are encrypted with the OS keychain (macOS Keychain, Windows DPAPI, libsecret/KWallet on Linux) via
Electron `safeStorage` and stored in `userData/credentials.json`, keyed by source id. Without a keychain (Linux
`basic_text`), passwords are kept in memory for the session only, and Settings → Security says so. They go to
DuckDB as temporary secrets, never in connection strings (which `duckdb_databases()` would show), and never into the
renderer, logs or project files. A secret for a remote file is scoped to that file's address.

## Files

Spreadsheets are opened with Simple Cell's readers: ZIP limits against zip bombs (entry count, sizes, compression ratio,
checked again after inflating), DOCTYPE stripped before XML parsing (no entity expansion, no external entities). VBA and
other macros are never run: `.xls` and `.xlsb` files are read by parsers that never open the macro storage or part, and nothing is
handed to another program for conversion. Encrypted workbooks are refused. Workbooks over 512 MB, XML files over
100 MB and custom map files over 25 MB are refused.

Simple Visual files (`.svisual`, charts shared with Simple Budget) are read only from this computer, refused over
5 MB, and checked field by field against [the format](SIMPLE_VISUAL_FORMAT.md) before anything reaches the engine:
names and values are text, never markup or formulas. A chart published for Simple Budget is written only to a file
the user picked in a save dialog on this computer (remembered as `write-visual:<path>` in `trusted-sources.json`, which
a project can't add to): a project names its `publish.path`, but the main process refuses to write anywhere not picked
here, and checks the file's contents against the format again before writing it whole (temporary file, then rename),
readable by its owner only. The file isn't encrypted: it holds the chart's numbers in plain text.

Arrow/Feather files are decoded in JavaScript (Apache Arrow, a bounded LZ4 decoder, ZSTD from Node). Custom GeoJSON is
checked (areas only, a text property to name them) and stored in the project.

## What a project can contain

Formulas are SQL, checked by the same gate. Custom visuals are ECharts options in JSON: only data placeholders are
replaced, prototype keys are dropped, no string is evaluated as code, and their tooltips are plain text (no HTML). Map
data and images stay inside the project; the page's CSP allows images only from the app itself and `data:`/`blob:`
URLs. A dashboard's **URL actions** open a page only when the reader clicks a mark: the clicked values are
URL-encoded into the address, and only `http:`, `https:` and `mailto:` addresses go to the system browser (checked in
the page and again in the main process). A **portable copy** (File → Save a Portable Copy) contains the tables' data itself: share it as you would the
data.

## Password-protected workbooks

A workbook's password is asked for when it is added and kept only in the system keychain, keyed by the source (like
database passwords). Decryption (AES with SHA-512 key derivation, [MS-OFFCRYPTO] Agile Encryption) runs in the engine
process, in memory; the decrypted workbook is never written to disk (only the extracted table, in the cache, as for
any workbook). The password check uses the file's verifier, so a wrong password is reported, not mistaken for damage.

## Network

An Athena source runs queries that AWS bills for and writes their results to an S3 location. In a project from
elsewhere, the approval prompt shows that location, and changing it (or the workgroup) asks again. A Google Sheets
source contacts only `docs.google.com` and `www.googleapis.com` (and the token address inside a service account's key,
https only), with a read-only Drive scope.

Simple Viz contacts only the databases and web/cloud addresses the user adds and, once a day if enabled, GitHub's
release feed for updates (downloads are checked against the release's SHA-512; installing always asks first). No
telemetry.

Background map tiles are off by default. When the user sets a tile server (Settings → Data and refresh), the main
process fetches tiles from that address only: https (or http on this computer), tile coordinates checked as
integers in range, images only (PNG, JPEG, WebP) up to 2 MB, a 15 s time limit, kept in memory. The window's content
policy is unchanged (it still makes no network requests); tiles reach it as image data. The tile server learns which
map areas are viewed, which the setting says.

## Dependencies

CI runs `npm audit --omit=dev` (what ships) and CodeQL on every push. DuckDB extensions are pinned by SHA-256
(`scripts/duckdb-extensions.lock.json`) and DuckDB verifies their signatures when loading.
