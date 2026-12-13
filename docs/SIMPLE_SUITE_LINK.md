# The Simple Suite link, version 1

How Simple Viz reads Simple Budget's data live, on one computer. Simple Budget serves and Simple Viz connects.
The same text is in both apps' repositories.

Simple Budget stays the only owner of the data. Its database is encrypted, and only Simple Budget's process holds
the key, so the link works only while Simple Budget is running and unlocked. Nothing else ever opens `budget.db`.
Every table is computed by Simple Budget's own window from the data it already shows, so a figure read over the
link is the figure Simple Budget shows. Nothing reaches the bank: refreshing over the link never syncs.

## Finding Simple Budget

While it runs, Simple Budget writes a discovery file in a folder only this user can open (created 0700 on Unix,
under the user's own profile on Windows):

| System | Folder |
|---|---|
| Linux and other Unix | `$XDG_RUNTIME_DIR/simple-suite/`, or `~/.local/state/simple-suite/` without it |
| macOS | `$TMPDIR/simple-suite/` (per user, and short: a socket path holds at most 104 bytes) |
| Windows | `%LOCALAPPDATA%\Simple Suite\` |

`SIMPLE_SUITE_DIR` overrides the folder for both apps, for tests.

`simple-budget.json` (mode 0600) holds no secret:

```json
{ "protocol": 1, "app": "Simple Budget", "appVersion": "0.4.0", "endpoint": "/run/user/1000/simple-suite/simple-budget.sock",
  "pid": 4242, "startedAt": "2026-12-11T23:00:00Z" }
```

* **Unix:** the endpoint is a socket (mode 0600) in that folder. Simple Budget refuses to use a folder that is a
  link, belongs to someone else, or is open to others. On every connection it checks that the peer runs as the
  same user.
* **Windows:** the endpoint is a named pipe with a random name, so no one can take it first. Its access list
  allows only the current user, and remote clients are refused.

The file and the socket are removed when Simple Budget quits. A file left by a crash names an endpoint nothing
answers on.

## Frames

Each message is a 4-byte big-endian length, then that many bytes of UTF-8 JSON, at most 16 MiB. Anything else
closes the connection: an empty or longer frame, invalid JSON, an unknown `op`, or an `id` that isn't a positive
integer.

A request carries an `id`, unique on its connection, and an `op`. It gets one reply with the same `id`: either
`{ "id", "ok": true, "result" }` or `{ "id", "ok": false, "error": { "code", "message" } }`. Events carry no
`id`: `{ "event", ... }`.

## Pairing

The first message must be `hello`; anything else is refused with `unauthorized`. A connection that sends nothing
for 10 seconds is closed.

```json
{ "id": 1, "op": "hello", "client": "Simple Viz", "version": "0.4.0", "protocol": 1, "scopes": ["read", "dashboards"],
  "profileId": "5b0f…", "token": "…" }
```

* **With a token Simple Budget issued for the open profile, and not revoked:** the reply is
  `{ "protocol", "appVersion", "profileId", "profileLabel", "scopes" }`.
* **With `profileId`** (the profile its token is for) **while another profile is open:** `other_profile`. The app
  keeps its token and asks the person to open that profile.
* **With a token it doesn't know** (revoked): `unauthorized`. The app forgets the token and connects again
  without one, which asks the person.
* **Without a token:** Simple Budget asks the person in its window. The window names the app, shows the program
  that connected (its path, for information only, since any program can call itself anything) and what the app
  will be able to do. If the person allows it, the reply also carries `token`: 32 random bytes, base64url.
  - Simple Budget keeps only the token's SHA-256. The app keeps the token in the system keychain, filed under
    `profileId`.
  - Refusing, closing the window or not answering within two minutes gives `denied`.
  - Only one request is shown at a time (`busy`). After three refusals, Simple Budget refuses to ask for 10
    minutes (`busy`).
* **While locked:** `hello` fails with `locked`, and nothing is asked.

Scopes:
* `read` (every table) is always granted.
* `dashboards` (publishing dashboards into Simple Budget and opening them back; see Dashboards below) is granted
  when asked for.

Settings → Connected apps lists paired apps, what they did, and a Disconnect button. Disconnecting voids the
token and closes the app's connections at once, after a `revoked` event.

## Requests

| `op` | Arguments | Result |
|---|---|---|
| `describe` | | `{ schemaHash, datasets: [{ name, label, about, columns: [{ name, type, label }] }], relationships: [{ from: [table, column], to: [table, column] }], calcs: [{ name, table, expr, format }], pending: { include, reconcile } }` |
| `read` | `dataset`, `offset` (default 0), `limit` (default 10,000, at most 50,000) | `{ columns, rows, total, fingerprint }` |
| `subscribe` | `datasets: [name]` | `{}`, then `changed` events for those tables |

* **Types.** A column's type is a DuckDB type name: `VARCHAR`, `DATE` (`YYYY-MM-DD` text), `BIGINT`, `DOUBLE`,
  `BOOLEAN` or `DECIMAL(18,2)`.
* **Money** is `DECIMAL(18,2)` dollars, sent as whole cents: a JSON integer the reader divides by 100. No floating
  point ever touches an amount.
* **Rows** are arrays in column order. A table is built once per change of the data, so the pages of one read
  agree.
* **Values** are `null` or the JSON kind of their type: an integer for `BIGINT` and `DECIMAL(18,2)`, `true`/`false`
  for `BOOLEAN` (never 0/1), a number for `DOUBLE`, a string for `VARCHAR`, and an existing date for `DATE`. Table
  names are lowercase letters, digits and underscores (at most 60); column names are identifiers (letters, digits and
  underscores, not starting with a digit, at most 64). Simple Budget refuses to send a table that breaks this, and a
  reader refuses one it receives: a wrong value fails the read rather than becoming a silent `null`.
* **`fingerprint`** changes only when the table's rows change.
* **`schemaHash`** changes only when a table or column is added, removed or retyped.
* **`calcs`** are the person's calculated fields in Simple Budget's own formula language, for the app to
  translate.

### Tables

| Name | What it is |
|---|---|
| `transactions` | What every total counts: pending transactions included unless Simple Budget is set to count only posted ones. Split lines are rows of their own. |
| `transactions_all` | Every transaction, pending and posted, whatever that setting. `status` is the bank's (`Pending`/`Posted`); `counted` says whether totals include it. |
| `pending_transactions` | Only the ones the bank hasn't posted. |
| `accounts` | Accounts and cards: the bank's balance and available balance (never changed by Simple Budget), the pending total, and a projected balance, which is an estimate. |
| `categories`, `merchants`, `tags` | To join on, by id. |
| `balances` | Each account's balance at every month end and today (history). |
| `networth` | Assets, debts, net worth and liquid assets at every month end. |
| `budgets` | Every budget line in the current period and the 12 before it. |
| `recurring` | Bills, subscriptions (`kind` = `subscription`), paychecks and other series. |
| `flows` | Income into a total and out to spending and savings. |
| `holdings`, `debts`, `goals` | Investments, debts with their terms, savings goals. |

The transaction tables have `txn_id`, `account_id`, `category_id` and `merchant_id`. `describe` lists how they
join `accounts`, `categories` and `merchants`.

### Dashboards

A dashboard made in Simple Viz is published into Simple Budget as a dashboard package: the format of
simple-viz-to-budget-core (`DASHBOARD_PACKAGE.md` there), the design only, never rows, file paths or credentials.
Simple Budget keeps it and shows it with its own engine, so it works without Simple Viz. These requests need the
`dashboards` scope; without it they answer `forbidden`.

| `op` | Arguments | Result |
|---|---|---|
| `dashboards.list` | | `[{ id, name, revision, updatedAt, savedBy, section, home }]` |
| `dashboards.get` | `dashboard` (its id) | the same, with `body` (the package as JSON text) and `userState` |
| `dashboards.put` | `package` (a JSON object), `baseRevision` (the revision it was made from; `null` for a new one), `resetViewers` (optional) | `{ revision, dashboard, problems }`, or `{ conflict: { revision, updatedAt, savedBy } }` |
| `dashboards.history` | `dashboard` | `[{ revision, name, savedAt, savedBy }]`, newest first, the latest 50 |
| `dashboards.restore` | `dashboard`, `revision` | as `put`: the old revision becomes a new one |
| `dashboards.delete` | `dashboard` | `{}` |
| `dashboards.native` | | Simple Budget's own dashboards (made in its chart builder): `{ dashboards: [{ id, name, charts: [{ id, title, type }] }], accounts, categories, ranges: [{ id, label }] }` |
| `dashboards.convert` | `dashboard`, `tile` (optional: one chart), `filters` (optional: `{ accounts, categories, range }`) | `{ body, report }`: the dashboard, or that chart, as a package (JSON text), and what has no equivalent in it |

* **Ids.** A package's `id` is 8 to 64 letters, digits and dashes, starting with a letter or digit. The argument is
  `dashboard`, not `id`, which every frame already uses.
* **Checks.** Simple Budget checks the size (20 MB at most), the format and the version, then its window checks the
  whole package with the shared core: every part, every dataset's SQL through the same gate as Simple Viz's (one
  `SELECT` over the package's tables and datasets, no files, no network, no settings), the engine version, and every
  table and column it reads against the ones Simple Budget offers. Anything wrong is `invalid`, with a message
  saying what. A dataset can't take the name of one of Simple Budget's tables.
* **Revisions.** `put` is accepted only when `baseRevision` is the revision Simple Budget has (`null` when it has
  none). Otherwise nothing changes and the result is a `conflict`, with the revision Simple Budget has (0: it was
  deleted), when and by whom. The app then asks the person: overwrite (publish again with that revision as the base),
  open theirs, or publish as a copy (a new id). Simple Budget keeps each dashboard's latest 50 revisions.
* **Viewers' choices.** Filters, the page shown and parameter values chosen in Simple Budget are kept across
  revisions, unless `resetViewers` is `true`.
* **`placement`** in the package: `home: true` shows it instead of the Overview dashboard (one at most);
  `section` is kept for a later version.

After `put`, `restore` or `delete`, Simple Budget shows the change at once. Its "Edit in Simple Viz" starts Simple
Viz with one argument, `--budget-dashboard=<id>`, and Simple Viz opens it with `dashboards.get`.

`native` and `convert` are how an app adds Simple Budget's own dashboards and charts to a project it has open. The
window converts them as its "Open in Simple Viz" does; nothing is kept in Simple Budget. In `convert`, `filters`
replace the dashboard's: `accounts` and `categories` (names from `native`, 500 at most) when any are given, the
dates when `range` is given (one of `native`'s `ranges` ids, or `null` for each chart's own). They become the
charts' own filters. Simple Budget's "Open in Simple Viz → Add to the open project" starts Simple Viz with one
argument, `--budget-add=<id>`, and Simple Viz adds that dashboard with `dashboards.convert`. Both requests are new
in Simple Budget 0.4.1; 0.4.0 closes the connection when it gets one, as it does for any request it doesn't know.

## Events

| `event` | Fields | When |
|---|---|---|
| `changed` | `datasets: { name: fingerprint }` | After a sync, an import, an edit, a preference change or a saved budget, goal or field. Only for subscribed tables whose fingerprint differs from the one the app last read or was told. |
| `locked` | | Simple Budget locked or opened another profile. The connection then closes; the app keeps nothing it read beyond memory and connects again later. |
| `revoked` | | The person disconnected this app. The connection then closes, and the token is void. |

## Errors

`locked`, `denied`, `busy`, `unauthorized` (no hello, or an unknown token), `other_profile`, `forbidden` (scope missing),
`invalid` (bad arguments, or a different protocol version), `timeout` (Simple Budget took over 30 seconds),
`internal`. Messages are sentences for people.

## Versions

`protocol` changes only for incompatible changes. `hello` with a different one is refused, with a message to
update the older app. New optional fields, tables and columns don't change it; readers ignore what they don't
know.
