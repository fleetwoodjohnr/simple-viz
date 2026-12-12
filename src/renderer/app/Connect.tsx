// Adding data: the sheet picker for spreadsheets, the PostgreSQL connection dialog, and relinking moved files.

import { useEffect, useState } from 'react'
import { FileSpreadsheet, Globe2, Loader2, Server, Table2, Tag, Sparkles } from 'lucide-react'
import { useApp, get, set as setStore, toast } from '../state/store'
import * as P from '../state/project'
import { close } from './Dialogs'
import { Btn, Field, Modal, Segmented, cx, inputCls } from '../ui'
import { newId } from '@/core/project/sviz'
import { DEFAULT_REFRESH, FILE_FORMATS, SERVER, extractOnly, isRemotePath, isSheetFormat, odbcProblem, toAlias, type DbSource, type FileFormat, type FileSource, type RemoteOptions, type ServerKind } from '@/shared/project'

type SheetRef = { ref: string; kind: 'sheet' | 'table' | 'name' | 'detected'; rows: number; columns: number; sheet?: string }

export function SheetPicker({ path }: { path: string }) {
  const [tables, setTables] = useState<SheetRef[] | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [range, setRange] = useState('')
  const [error, setError] = useState('')
  // A password-protected workbook: asked for, used to list its sheets, then kept in the keychain with the source.
  const [password, setPassword] = useState<string | null>(null)
  const [typed, setTyped] = useState('')
  const name = path.split(/[\\/]/).pop()!
  const needsPassword = /protected with a password|password is wrong/i.test(error)
  useEffect(() => {
    setError('')
    window.simpleViz.sheetTables(path, password ?? undefined).then(
      (t) => {
        setTables(t)
        // Excel tables are the cleanest data when present; otherwise every sheet, or the tables found inside a sheet that
        // has titles, notes or several tables (Tableau's Data Interpreter).
        const tbls = t.filter((x) => x.kind === 'table')
        const found = (sheet: string) => t.filter((x) => x.kind === 'detected' && x.sheet === sheet)
        setPicked(new Set((tbls.length ? tbls : t.filter((x) => x.kind === 'sheet').flatMap((x) => (found(x.ref).length ? found(x.ref) : [x]))).map((x) => x.ref)))
      },
      (e: Error) => setError(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    )
  }, [path, password])
  const toggle = (ref: string) => setPicked((s) => (s.has(ref) ? new Set([...s].filter((x) => x !== ref)) : new Set([...s, ref])))
  const refs = [...picked, ...(range.trim() ? [range.trim()] : [])]
  const add = async () => {
    const ext = name.split('.').pop()!.toLowerCase()
    const src = P.fileSource(path, FILE_FORMATS[ext], refs)
    if (password) await window.simpleViz.credentialSet(src.id, password)
    P.addSource(password ? { ...src, encrypted: true } : src)
    close()
  }
  const icon = { sheet: <FileSpreadsheet className="size-4 text-text-3" />, table: <Table2 className="size-4 text-text-3" />, name: <Tag className="size-4 text-text-3" />, detected: <Sparkles className="size-4 text-text-3" /> }
  return (
    <Modal open onOpenChange={(o) => !o && close()} title={`Add data from ${name}`} description="Choose the sheets, Excel tables or named ranges to use. Each becomes a table you can query with SQL." width={520} footer={<><Btn onClick={close}>Cancel</Btn><Btn variant="primary" disabled={!refs.length} onClick={add} data-testid="sheet-add">Add {refs.length || ''}</Btn></>}>
      {needsPassword ? (
        <form className="space-y-2" onSubmit={(e) => (e.preventDefault(), setPassword(typed))}>
          <p className="text-[13px] text-text-2">{error}</p>
          <div className="flex gap-2">
            <input type="password" autoFocus aria-label="Workbook password" className={inputCls} value={typed} onChange={(e) => setTyped(e.target.value)} data-testid="workbook-password" />
            <Btn type="submit" variant="primary" disabled={!typed} data-testid="workbook-unlock">
              Open
            </Btn>
          </div>
          <p className="text-[11.5px] text-text-3">The password is kept in your system keychain, never in the project file.</p>
        </form>
      ) : error ? (
        <p className="text-[13px] text-danger">{error}</p>
      ) : !tables ? (
        <div className="flex items-center gap-2 py-6 text-[13px] text-text-3"><Loader2 className="size-4 animate-spin" /> Reading the workbook…</div>
      ) : (
        <>
          <ul className="max-h-[300px] space-y-1 overflow-y-auto" data-testid="sheet-list">
            {tables.map((t) => (
              <li key={`${t.kind}:${t.ref}`}>
                <label className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-hover">
                  <input type="checkbox" checked={picked.has(t.ref)} onChange={() => toggle(t.ref)} className="size-4 accent-[var(--accent)]" />
                  {icon[t.kind]}
                  <span className="flex-1 text-[13px] font-medium">{t.ref}</span>
                  <span className="text-[11.5px] text-text-3">
                    {t.kind === 'sheet' ? 'Sheet' : t.kind === 'table' ? 'Table' : t.kind === 'detected' ? 'Table found in the sheet' : 'Named range'} · {t.rows.toLocaleString()} rows × {t.columns} cols
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <div className="mt-4">
            <Field label="Or a cell range" hint="For example Sales!A3:F500. The first row holds the column names.">
              <input className={inputCls} value={range} onChange={(e) => setRange(e.target.value)} placeholder="Sheet!A1:D100" aria-label="Cell range" />
            </Field>
          </div>
        </>
      )}
    </Modal>
  )
}

export function ConnectDialog({ kind = 'postgres' }: { kind?: ServerKind }) {
  const settings = useApp((s) => s.settings)
  const info = SERVER[kind]
  const [f, setF] = useState({ name: '', host: kind === 'bigquery' ? 'bigquery.googleapis.com' : kind === 'athena' ? 'us-east-1' : 'localhost', port: info.port, database: info.database, user: '', password: '', workgroup: 'primary', output: '', table: '', sslmode: 'prefer' as DbSource['sslmode'], mode: 'extract' as DbSource['mode'], timeoutSec: settings.refreshTimeoutSec })
  const [tables, setTables] = useState<string[] | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [keychain, setKeychain] = useState<{ secure: boolean } | null>(null)
  const [id] = useState(newId)
  useEffect(() => void window.simpleViz.credentialStatus().then(setKeychain), [])
  const upd = (patch: Partial<typeof f>) => {
    setF((x) => ({ ...x, ...patch }))
    setTables(null)
    setError('')
  }
  const odbc = kind === 'odbc'
  // ODBC reaches a database through a driver's own settings: there is no host or port, and the "database" is a DSN or connection string.
  const problem = odbc && f.database.trim() ? odbcProblem(f.database.trim()) : null
  const source = (): DbSource => ({ id, kind, name: f.name || (odbc ? `ODBC ${f.database.trim().replace(/^DSN=/i, '').slice(0, 40)}` : `${f.database || info.label} on ${f.host}`), host: odbc ? '' : f.host.trim(), port: odbc ? undefined : Number(f.port) || info.port, ...(kind === 'athena' ? { workgroup: f.workgroup.trim() || undefined, output: f.output.trim() || undefined } : {}), database: f.database.trim(), user: f.user.trim(), sslmode: f.sslmode, mode: f.mode, timeoutSec: f.timeoutSec, tables: [], refresh: { ...DEFAULT_REFRESH, watch: false } })
  const test = async () => {
    setBusy(true)
    setError('')
    try {
      const t = await window.simpleViz.connectionTables({ source: source(), password: f.password })
      setTables(t)
      setPicked(new Set(t.length <= 8 ? t : []))
    } catch (e) {
      setError((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    } finally {
      setBusy(false)
    }
  }
  const add = async () => {
    if (f.password) await window.simpleViz.credentialSet(id, f.password)
    const taken = P.usedNames()
    const tablesOut = [...picked].map((ref) => {
      const alias = P.uniqueAlias(ref.split('.').pop()!, taken)
      taken.add(alias)
      return { alias, ref }
    })
    P.addSource({ ...source(), tables: tablesOut })
    close()
  }
  return (
    <Modal
      open
      onOpenChange={(o) => !o && close()}
      title={
        <span className="flex items-center gap-2">
          <Server className="size-4 text-accent-ink" /> Connect to {info.label}
        </span>
      }
      description={`Simple Viz only reads from the database${extractOnly(kind) ? ' (tables are copied into a fast local cache and refreshed)' : ''}. The password is kept in your system keychain, never in the project file.`}
      width={560}
      footer={
        <>
          <Btn onClick={close}>Cancel</Btn>
          {tables ? (
            <Btn variant="primary" disabled={!picked.size} onClick={add} data-testid="pg-add">
              Add {picked.size} table{picked.size === 1 ? '' : 's'}
            </Btn>
          ) : (
            <Btn variant="primary" disabled={busy || (odbc ? !f.database.trim() || !!problem : !f.host) || ((kind === 'postgres' || kind === 'trino' || kind === 'bigquery' || kind === 'snowflake' || kind === 'databricks') && !f.database)} onClick={test} data-testid="pg-test">
              {busy && <Loader2 className="size-4 animate-spin" />} Connect
            </Btn>
          )}
        </>
      }
    >
      <div className="mb-3">
        <select aria-label="Database type" className={cx(inputCls, 'w-56')} value={kind} onChange={(e) => setStore({ dialog: { kind: 'connect-db', kind2: e.target.value as ServerKind } })} data-testid="db-type">
          {(Object.keys(SERVER) as ServerKind[]).map((k) => (
            <option key={k} value={k}>
              {SERVER[k].label}
            </option>
          ))}
        </select>
      </div>
      <div className="grid grid-cols-[1fr_110px] gap-3">
        {odbc ? (
          <div className="col-span-2">
            <Field label="Data source name (DSN) or connection string" hint={problem ?? 'A data source set up in your computer’s ODBC manager, or for example Driver={PostgreSQL};Server=db.example.com;Database=sales — without the password.'}>
              <input className={inputCls} value={f.database} onChange={(e) => upd({ database: e.target.value })} aria-label="Data source name or connection string" spellCheck={false} data-testid="pg-database" />
            </Field>
          </div>
        ) : (
          <>
        <Field label={kind === 'snowflake' ? 'Account address' : kind === 'databricks' ? 'Workspace address' : kind === 'athena' ? 'Region (or endpoint)' : 'Host'} hint={kind === 'snowflake' ? 'e.g. xy12345.eu-west-1.snowflakecomputing.com' : kind === 'databricks' ? 'e.g. adb-1234567890.12.azuredatabricks.net' : kind === 'athena' ? 'e.g. eu-west-1' : kind === 'hana' || kind === 'teradata' ? `Needs ${kind === 'hana' ? 'SAP’s' : 'Teradata’s'} ODBC driver installed on this computer.` : undefined}>
          <input className={inputCls} value={f.host} onChange={(e) => upd({ host: e.target.value })} aria-label="Host" data-testid="pg-host" />
        </Field>
        <Field label="Port">
          <input className={inputCls} type="number" value={f.port} onChange={(e) => upd({ port: Number(e.target.value) })} aria-label="Port" data-testid="pg-port" />
        </Field>
        <Field label={kind === 'mysql' ? 'Database (empty: all)' : kind === 'athena' ? 'Database (or catalog.database; empty: all)' : kind === 'hana' ? 'Tenant database (optional)' : kind === 'teradata' ? 'Default database (optional)' : kind === 'trino' || kind === 'databricks' ? 'Catalog (or catalog.schema)' : kind === 'bigquery' ? 'Project (or project.dataset)' : kind === 'snowflake' ? 'Database (or DATABASE.SCHEMA)' : kind === 'oracle' ? 'Service name' : 'Database'}>
          <input className={inputCls} value={f.database} onChange={(e) => upd({ database: e.target.value })} aria-label="Database" data-testid="pg-database" />
        </Field>
        <Field label="SSL">
          <select className={inputCls} value={f.sslmode} onChange={(e) => upd({ sslmode: e.target.value as DbSource['sslmode'] })} aria-label="SSL mode">
            <option value="disable">Off</option>
            <option value="prefer">Prefer</option>
            <option value="require">Require</option>
            <option value="verify-full">Verify</option>
          </select>
        </Field>
          </>
        )}
        {kind === 'athena' && (
          <>
            <Field label="Workgroup">
              <input className={inputCls} value={f.workgroup} onChange={(e) => upd({ workgroup: e.target.value })} aria-label="Workgroup" data-testid="athena-workgroup" />
            </Field>
            <div />
            <div className="col-span-2">
              <Field label="Query results location" hint="Athena writes each query’s results to S3. Empty: the workgroup’s own location.">
                <input className={inputCls} value={f.output} placeholder="s3://my-bucket/athena-results/" onChange={(e) => upd({ output: e.target.value })} aria-label="Query results location" spellCheck={false} data-testid="athena-output" />
              </Field>
            </div>
          </>
        )}
        {kind === 'bigquery' || kind === 'snowflake' ? (
          <div className="col-span-2">
            {kind === 'snowflake' && (
              <Field label="User">
                <input className={inputCls} value={f.user} onChange={(e) => upd({ user: e.target.value })} aria-label="User" autoComplete="off" data-testid="pg-user" />
              </Field>
            )}
            <Field label={kind === 'bigquery' ? 'Service account key (JSON) or access token' : 'Private key (PEM, key-pair authentication) or OAuth token'} hint={kind === 'bigquery' ? 'Read-only access is asked for. Kept in your system keychain, never in the project file.' : 'Kept in your system keychain, never in the project file. The user’s default warehouse runs the queries.'}>
              <textarea className={cx(inputCls, 'h-20 py-1.5 font-mono text-[11.5px]')} value={f.password} onChange={(e) => upd({ password: e.target.value })} aria-label="Service account key" autoComplete="off" spellCheck={false} data-testid="pg-password" />
            </Field>
          </div>
        ) : (
          <>
        <Field label={kind === 'databricks' ? 'SQL warehouse ID' : kind === 'athena' ? 'Access key ID' : odbc ? 'User (optional)' : 'User'}>
          <input className={inputCls} value={f.user} onChange={(e) => upd({ user: e.target.value })} aria-label="User" autoComplete="off" data-testid="pg-user" />
        </Field>
        <div />
        <Field label={kind === 'databricks' ? 'Personal access token' : kind === 'athena' ? 'Secret access key' : odbc ? 'Password (optional)' : 'Password'} hint={keychain && !keychain.secure ? 'No system keychain was found: the password is kept until you quit.' : undefined}>
          <input className={inputCls} type="password" value={f.password} onChange={(e) => upd({ password: e.target.value })} aria-label="Password" autoComplete="off" data-testid="pg-password" />
        </Field>
          </>
        )}
      </div>
      {!extractOnly(kind) && (
      <div className="mt-4 flex items-center justify-between gap-4 rounded-lg bg-panel-2 px-3 py-2.5 shadow-[0_0_0_1px_var(--border)]">
        <div>
          <div className="text-[13px] font-medium">How to use the data</div>
          <div className="text-[12px] text-text-3">{f.mode === 'extract' ? 'Copy into a fast local cache; refreshed on open and on demand. Works offline.' : 'Query the server every time (filters run on the server). Needs the connection.'}</div>
        </div>
        <Segmented value={f.mode} onChange={(v) => upd({ mode: v })} label="Connection mode" options={[{ value: 'extract', label: 'Extract' }, { value: 'live', label: 'Live' }]} />
      </div>
      )}
      {error && (
        <p className="mt-3 rounded-lg bg-danger/10 px-3 py-2 text-[12.5px] text-danger" role="alert" data-testid="pg-error">
          {error}
        </p>
      )}
      {tables && (
        <div className="mt-4">
          <div className="mb-1.5 flex items-center justify-between text-[12px] font-medium text-text-2">
            <span>Tables ({tables.length})</span>
            <button className="text-accent-ink hover:underline" onClick={() => setPicked(new Set(picked.size === tables.length ? [] : tables))}>
              {picked.size === tables.length ? 'Select none' : 'Select all'}
            </button>
          </div>
          <ul className="max-h-[220px] overflow-y-auto rounded-lg border border-border" data-testid="pg-tables">
            {tables.map((t) => (
              <li key={t}>
                <label className="flex cursor-pointer items-center gap-3 px-3 py-1.5 hover:bg-hover">
                  <input type="checkbox" checked={picked.has(t)} onChange={() => setPicked((s) => (s.has(t) ? new Set([...s].filter((x) => x !== t)) : new Set([...s, t])))} className="size-4 accent-[var(--accent)]" />
                  <span className="text-[13px]">{t}</span>
                </label>
              </li>
            ))}
          </ul>
          {(odbc || kind === 'hana' || kind === 'teradata') && (
            // Not every database lists its tables over ODBC: a table can be named.
            <form
              className="mt-2 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                const t = f.table.trim()
                if (!t) return
                if (!tables.includes(t)) setTables([...tables, t])
                setPicked((s) => new Set([...s, t]))
                setF((x) => ({ ...x, table: '' }))
              }}
            >
              <input className={inputCls} value={f.table} placeholder="Or type a table: schema.table" onChange={(e) => setF((x) => ({ ...x, table: e.target.value }))} aria-label="Table name" spellCheck={false} data-testid="odbc-table" />
              <Btn type="submit" disabled={!f.table.trim()} data-testid="odbc-table-add">
                Add to list
              </Btn>
            </form>
          )}
        </div>
      )}
    </Modal>
  )
}

const PLACEHOLDER = { http: 'https://example.com/data/sales.csv', s3: 's3://my-bucket/folder/sales.parquet', azure: 'az://container/folder/sales.csv', gsheets: 'https://docs.google.com/spreadsheets/d/…' }
const SCHEME = { http: /^https?:\/\//i, s3: /^(s3|s3a|s3n|r2|gcs|gs):\/\//i, azure: /^(az|azure|abfss):\/\//i, gsheets: /^https:\/\/docs\.google\.com\/spreadsheets\/d\/[A-Za-z0-9_-]{20,}/ }
const STARTS = { http: 'https://', s3: 's3://', azure: 'az://', gsheets: 'https://docs.google.com/spreadsheets/d/ (copy it from the browser)' }
const FORMAT_LABELS: Record<FileFormat, string> = { csv: 'CSV', tsv: 'TSV', json: 'JSON', jsonl: 'JSON Lines', parquet: 'Parquet', arrow: 'Arrow / Feather', xlsx: 'Excel', xls: 'Excel 97–2003 (.xls)', xlsb: 'Excel binary (.xlsb)', ods: 'OpenDocument', xml2003: 'Excel XML 2003', visual: 'Simple Visual (Simple Budget chart)' }

/** A file on the web, in S3 (or S3-compatible storage) or in Azure Blob storage. Secrets go to the keychain. */
export function RemoteDialog({ initial = 'http' }: { initial?: RemoteOptions['provider'] }) {
  const [provider, setProvider] = useState<RemoteOptions['provider']>(initial)
  const [f, setF] = useState({ url: '', format: '' as FileFormat | '', region: '', endpoint: '', pathStyle: false, keyId: '', secret: '' })
  const [tables, setTables] = useState<string[] | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [id] = useState(newId)
  const upd = (patch: Partial<typeof f>) => {
    setF((x) => ({ ...x, ...patch }))
    setTables(null)
    setError('')
  }
  const url = f.url.trim()
  const ext = url.split(/[?#]/)[0].split('.').pop()?.toLowerCase() ?? ''
  const gsheets = provider === 'gsheets'
  // Google exports a spreadsheet as an Excel workbook.
  const format = gsheets ? 'xlsx' : f.format || FILE_FORMATS[ext] || ''
  const sheets = isSheetFormat(format)
  const urlProblem = !url ? '' : !isRemotePath(url) || !SCHEME[provider].test(url) ? `The address should start with ${STARTS[provider]}` : /[\s'"\\]/.test(url) ? 'The address can’t contain spaces or quotes.' : !format ? 'Choose the file format.' : ''
  const source = (): FileSource => {
    const remote: RemoteOptions = provider === 's3' ? { provider, region: f.region.trim() || undefined, endpoint: f.endpoint.trim() || undefined, urlStyle: f.pathStyle ? 'path' : undefined, keyId: f.keyId.trim() || undefined, hasSecret: !!f.secret } : { provider, hasSecret: !!f.secret }
    const name = gsheets ? 'Google Sheets spreadsheet' : decodeURIComponent(url.split(/[?#]/)[0].split('/').filter(Boolean).pop() ?? 'data')
    return { id, kind: 'file', name, format: format as FileFormat, path: url, remote, tables: [], refresh: { ...DEFAULT_REFRESH, watch: false } }
  }
  const test = async () => {
    setBusy(true)
    setError('')
    try {
      const t = await window.simpleViz.connectionTables({ source: source(), password: f.secret || undefined })
      setTables(t)
      setPicked(new Set(sheets ? t.slice(0, 1) : t))
    } catch (e) {
      setError((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    } finally {
      setBusy(false)
    }
  }
  const add = async () => {
    if (f.secret) await window.simpleViz.credentialSet(id, f.secret)
    const taken = P.usedNames()
    const tablesOut = [...picked].map((ref) => {
      const alias = P.uniqueAlias(toAlias(ref.split('!')[0]), taken)
      taken.add(alias)
      return sheets ? { alias, ref } : { alias }
    })
    P.addSource({ ...source(), tables: tablesOut })
    close()
  }
  const secretLabel = provider === 's3' ? 'Secret access key' : provider === 'azure' ? 'Connection string' : gsheets ? 'Service account key (JSON) — only for a spreadsheet that isn’t shared by link' : 'Access token (optional)'
  return (
    <Modal
      open
      onOpenChange={(o) => !o && close()}
      title={
        <span className="flex items-center gap-2">
          <Globe2 className="size-4 text-accent-ink" /> Add a file from the web or cloud storage
        </span>
      }
      description="Read on open and when you refresh; it is never changed. Keys and tokens are kept in your system keychain, never in the project file."
      width={580}
      footer={
        <>
          <Btn onClick={close}>Cancel</Btn>
          {tables ? (
            <Btn variant="primary" disabled={!picked.size} onClick={add} data-testid="remote-add">
              Add
            </Btn>
          ) : (
            <Btn variant="primary" disabled={busy || !url || !!urlProblem} onClick={test} data-testid="remote-test">
              {busy && <Loader2 className="size-4 animate-spin" />} Connect
            </Btn>
          )}
        </>
      }
    >
      <Segmented value={provider} onChange={(v) => (setProvider(v), setTables(null), setError(''))} label="Where the file is" options={[{ value: 'http', label: 'Web address' }, { value: 's3', label: 'Amazon S3 & compatible' }, { value: 'azure', label: 'Azure Blob' }, { value: 'gsheets', label: 'Google Sheets' }]} />
      <div className="mt-3 grid grid-cols-[1fr_150px] gap-3">
        <Field label="Address" hint={urlProblem || undefined}>
          <input className={inputCls} value={f.url} placeholder={PLACEHOLDER[provider]} onChange={(e) => upd({ url: e.target.value })} aria-label="Address" spellCheck={false} data-testid="remote-url" />
        </Field>
        <Field label="Format">
          <select className={inputCls} value={gsheets ? 'xlsx' : f.format} disabled={gsheets} onChange={(e) => upd({ format: e.target.value as FileFormat | '' })} aria-label="Format" data-testid="remote-format">
            <option value="">{FILE_FORMATS[ext] ? `Automatic (${FORMAT_LABELS[FILE_FORMATS[ext]]})` : 'Choose…'}</option>
            {(Object.keys(FORMAT_LABELS) as FileFormat[]).map((k) => (
              <option key={k} value={k}>
                {FORMAT_LABELS[k]}
              </option>
            ))}
          </select>
        </Field>
        {provider === 's3' && (
          <>
            <Field label="Access key ID">
              <input className={inputCls} value={f.keyId} onChange={(e) => upd({ keyId: e.target.value })} aria-label="Access key ID" autoComplete="off" spellCheck={false} data-testid="remote-key-id" />
            </Field>
            <Field label="Region">
              <input className={inputCls} value={f.region} placeholder="us-east-1" onChange={(e) => upd({ region: e.target.value })} aria-label="Region" data-testid="remote-region" />
            </Field>
            <Field label="Endpoint (S3-compatible services only)" hint="For example MinIO, Cloudflare R2, or storage.googleapis.com">
              <input className={inputCls} value={f.endpoint} placeholder="Amazon S3" onChange={(e) => upd({ endpoint: e.target.value })} aria-label="Endpoint" spellCheck={false} data-testid="remote-endpoint" />
            </Field>
            <label className="mt-6 flex items-center gap-2 text-[12.5px]">
              <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={f.pathStyle} onChange={(e) => upd({ pathStyle: e.target.checked })} /> Path-style addresses
            </label>
          </>
        )}
      </div>
      <div className="mt-3">
        <Field label={secretLabel} hint={provider === 'azure' ? 'From the storage account’s Access keys page.' : gsheets ? 'Share the spreadsheet with the service account’s email address (Viewer). Read-only access is asked for.' : undefined}>
          <input className={inputCls} type="password" value={f.secret} onChange={(e) => upd({ secret: e.target.value })} aria-label={secretLabel} autoComplete="off" data-testid="remote-secret" />
        </Field>
      </div>
      {error && (
        <p className="mt-3 rounded-lg bg-danger/10 px-3 py-2 text-[12.5px] text-danger" role="alert" data-testid="remote-error">
          {error}
        </p>
      )}
      {tables && (
        <div className="mt-4">
          <div className="mb-1.5 text-[12px] font-medium text-text-2">{sheets ? 'Sheets and tables' : 'Ready to add'}</div>
          <ul className="max-h-[200px] overflow-y-auto rounded-lg border border-border" data-testid="remote-tables">
            {tables.map((t) => (
              <li key={t}>
                <label className="flex cursor-pointer items-center gap-3 px-3 py-1.5 hover:bg-hover">
                  <input type="checkbox" checked={picked.has(t)} onChange={() => setPicked((x) => (x.has(t) ? new Set([...x].filter((y) => y !== t)) : new Set([...x, t])))} className="size-4 accent-[var(--accent)]" />
                  <span className="text-[13px]">{t}</span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  )
}

export function RelinkDialog({ sourceId }: { sourceId: string }) {
  const src = useApp((s) => s.project?.sources.find((x) => x.id === sourceId))
  const [suggestion, setSuggestion] = useState<string | null>(null)
  useEffect(() => {
    const projectPath = get().path
    if (!src?.path || !projectPath) return
    const sep = projectPath.includes('\\') ? '\\' : '/'
    const candidate = projectPath.slice(0, projectPath.lastIndexOf(sep) + 1) + src.path.split(/[\\/]/).pop()
    if (candidate !== src.path) void window.simpleViz.fileExists(candidate).then((ok) => ok && setSuggestion(candidate))
  }, [src])
  if (!src) return null
  const relink = (path: string) => {
    P.updateSource(src.id, { path })
    // Read the new file now (the engine restarts with it first).
    void P.configureEngine().then(() => P.refreshSources([src.id], true))
    close()
    toast(`${src.name} now reads ${path}`, 'success')
  }
  const find = async () => {
    const ext = src.path?.split('.').pop() ?? '*'
    const [p] = await window.simpleViz.pickFiles({ name: src.name, extensions: [ext] })
    if (p) relink(p)
  }
  return (
    <Modal open onOpenChange={(o) => !o && close()} title={`Find ${src.name}`} description="The file this source reads was moved or renamed. Point Simple Viz at its new location; charts and SQL keep working." width={520} footer={<><Btn onClick={close}>Cancel</Btn><Btn variant="primary" onClick={find}>Find file…</Btn></>}>
      <p className="select-text break-all rounded-lg bg-panel-2 px-3 py-2 font-mono text-[12px] text-text-2">{src.path}</p>
      {suggestion && (
        <div className={cx('mt-3 flex items-center justify-between gap-3 rounded-lg border border-accent/40 bg-accent-soft px-3 py-2')}>
          <span className="min-w-0 break-all text-[12.5px]">Found next to the project: {suggestion}</span>
          <Btn size="sm" variant="primary" onClick={() => relink(suggestion)}>
            Use it
          </Btn>
        </div>
      )}
      <div className="mt-3 flex items-center justify-between">
        <span className="text-[12.5px] text-text-2">Remove this source instead</span>
        <Btn size="sm" variant="danger" onClick={() => (P.removeSource(src.id), close())}>
          Remove
        </Btn>
      </div>
    </Modal>
  )
}

type BudgetOffer = Awaited<ReturnType<Window['simpleViz']['connectBudget']>>

/** Connect → Simple Budget (docs/SIMPLE_SUITE_LINK.md): Simple Budget asks the person, then the tables to use. */
export function BudgetDialog() {
  const [offer, setOffer] = useState<BudgetOffer | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [waiting, setWaiting] = useState(false)
  const connect = () => {
    setError(null)
    setWaiting(true)
    window.simpleViz.connectBudget().then(
      (o) => {
        setOffer(o)
        // Reconnecting keeps the project's tables; a first connect offers them all.
        const reads = get().project?.sources.find((s) => s.kind === 'simple-budget')?.tables.map((t) => t.ref!)
        setPicked(new Set(reads?.length ? reads : o.datasets.map((d) => d.name)))
        setWaiting(false)
      },
      (e: Error) => {
        setError(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
        setWaiting(false)
      }
    )
  }
  useEffect(connect, [])
  const add = () => {
    if (!offer) return
    P.connectBudget(offer, offer.datasets.filter((d) => picked.has(d.name)).map((d) => d.name))
    close()
  }
  return (
    <Modal
      open
      onOpenChange={(o) => !o && close()}
      title="Connect to Simple Budget"
      description="Your transactions, accounts, budgets and more, live: charts update when Simple Budget changes. The data stays in memory here; it’s never saved in a project or a package."
      width={540}
      footer={
        <>
          <Btn onClick={close}>Cancel</Btn>
          {offer ? (
            <Btn variant="primary" disabled={!picked.size} onClick={add} data-testid="budget-add">
              Add {picked.size || ''} tables
            </Btn>
          ) : (
            <Btn variant="primary" disabled={waiting} onClick={connect} data-testid="budget-connect">
              {waiting ? <Loader2 className="size-4 animate-spin" /> : null} Connect
            </Btn>
          )}
        </>
      }
    >
      {waiting && <p className="text-[13px] text-text-2" data-testid="budget-waiting">Switch to Simple Budget and choose Allow. Simple Budget must be open and unlocked.</p>}
      {error && (
        <p className="select-text text-[13px] text-danger" role="alert">
          {error}
        </p>
      )}
      {offer && (
        <>
          <p className="mb-2 text-[12.5px] text-text-2">
            Connected to “{offer.profileLabel}”. Choose the tables to use; each becomes a table you can chart and query.
          </p>
          <div className="max-h-[50vh] overflow-y-auto rounded-lg border border-border">
            {offer.datasets.map((d) => (
              <label key={d.name} className="flex cursor-pointer items-start gap-2 border-b border-border px-3 py-2 last:border-0 hover:bg-hover">
                <input
                  type="checkbox"
                  className="mt-0.5 accent-[var(--accent)]"
                  checked={picked.has(d.name)}
                  onChange={(e) => setPicked((s) => (e.target.checked ? new Set([...s, d.name]) : new Set([...s].filter((x) => x !== d.name))))}
                />
                <span className="min-w-0">
                  <span className="block text-[13px] font-medium">{d.label}</span>
                  <span className="block text-[12px] text-text-3">{d.about}</span>
                </span>
              </label>
            ))}
          </div>
        </>
      )}
    </Modal>
  )
}
