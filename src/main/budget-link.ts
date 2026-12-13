// Simple Viz's side of the Simple Suite link (docs/SIMPLE_SUITE_LINK.md): finds a running Simple Budget, pairs with
// it once (the token stays in the system keychain, per Budget profile), and reads its tables page by page. Budget data
// only ever stays in memory: it goes straight to the engine, never to the cache, a project file or a package.

import { app } from 'electron'
import { promises as fs } from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import * as creds from './credentials'

export const PROTOCOL = 1
const MAX_FRAME = 16 * 1024 * 1024
const PAGE = 50_000

export type ColumnType = 'VARCHAR' | 'DATE' | 'BIGINT' | 'DOUBLE' | 'BOOLEAN' | 'DECIMAL(18,2)'
export interface BudgetColumn {
  name: string
  type: ColumnType
  label: string
}
export interface BudgetDataset {
  name: string
  label: string
  about: string
  columns: BudgetColumn[]
}
/** A join key Simple Budget declares: [table, column] → [table, column]. */
export interface BudgetRelationship {
  from: [string, string]
  to: [string, string]
}
export interface Describe {
  schemaHash: string
  datasets: BudgetDataset[]
  relationships: BudgetRelationship[]
  calcs: { name: string; table: string; expr: string; format: string }[]
  pending: { include: boolean; reconcile: boolean }
}
export interface Table {
  columns: BudgetColumn[]
  rows: unknown[][]
  fingerprint: string
}
export interface Hello {
  profileId: string
  profileLabel: string
  scopes: string[]
  appVersion: string
}

/** An error from Simple Budget, with its code (docs/SIMPLE_SUITE_LINK.md § Errors), or `unavailable` when it isn't running. */
export class LinkError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message)
  }
}

/** Where Simple Budget writes its discovery file: a folder only this user can open. */
export function suiteDir(): string {
  if (process.env.SIMPLE_SUITE_DIR) return process.env.SIMPLE_SUITE_DIR
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'Simple Suite')
  if (process.platform === 'darwin') return path.join(os.tmpdir(), 'simple-suite')
  return path.join(process.env.XDG_RUNTIME_DIR ?? path.join(os.homedir(), '.local', 'state'), 'simple-suite')
}

const NOT_RUNNING = 'Simple Budget isn’t running. Open it, unlock it, and try again.'

async function endpoint(): Promise<string> {
  try {
    const info = JSON.parse(await fs.readFile(path.join(suiteDir(), 'simple-budget.json'), 'utf8')) as { protocol?: number; endpoint?: unknown }
    if (info.protocol !== PROTOCOL) throw new LinkError('invalid', `This Simple Budget speaks version ${String(info.protocol)} of the link; Simple Viz speaks version ${PROTOCOL}. Update the older one.`)
    if (typeof info.endpoint !== 'string' || !info.endpoint) throw new Error()
    return info.endpoint
  } catch (e) {
    if (e instanceof LinkError) throw e
    throw new LinkError('unavailable', NOT_RUNNING)
  }
}

/** One connection: length-prefixed JSON frames, requests matched to replies by id, events passed to `onEvent`. */
class Connection {
  private buf = Buffer.alloc(0)
  private last = 0
  private waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer?: NodeJS.Timeout }>()
  onEvent: (e: { event: string; [k: string]: unknown }) => void = () => {}
  onClose: () => void = () => {}

  private constructor(private socket: net.Socket) {
    socket.on('data', (d) => this.data(Buffer.from(d)))
    socket.on('close', () => {
      for (const w of this.waiting.values()) (clearTimeout(w.timer), w.reject(new LinkError('unavailable', 'The connection to Simple Budget closed.')))
      this.waiting.clear()
      this.onClose()
    })
    socket.on('error', () => {})
  }

  static open(): Promise<Connection> {
    return endpoint().then(
      (at) =>
        new Promise((resolve, reject) => {
          const s = net.createConnection(at)
          s.once('connect', () => resolve(new Connection(s)))
          s.once('error', () => reject(new LinkError('unavailable', NOT_RUNNING)))
        })
    )
  }

  private data(d: Buffer) {
    this.buf = Buffer.concat([this.buf, d])
    while (this.buf.length >= 4) {
      const n = this.buf.readUInt32BE(0)
      if (n === 0 || n > MAX_FRAME) return this.close()
      if (this.buf.length < 4 + n) return
      const body = this.buf.subarray(4, 4 + n)
      this.buf = this.buf.subarray(4 + n)
      let m: { id?: number; ok?: boolean; result?: unknown; error?: { code?: string; message?: string }; event?: string }
      try {
        m = JSON.parse(body.toString('utf8'))
      } catch {
        return this.close()
      }
      if (typeof m.event === 'string') {
        this.onEvent(m as { event: string })
        continue
      }
      const w = m.id !== undefined ? this.waiting.get(m.id) : undefined
      if (!w) continue
      this.waiting.delete(m.id!)
      clearTimeout(w.timer)
      if (m.ok) w.resolve(m.result)
      else w.reject(new LinkError(String(m.error?.code ?? 'internal'), String(m.error?.message ?? 'Simple Budget couldn’t answer.')))
    }
  }

  /** Sends a request; `wait` 0 waits as long as it takes (pairing: the person answers in Simple Budget). */
  request<T>(op: string, args: Record<string, unknown> = {}, wait = 60_000): Promise<T> {
    const id = ++this.last
    const body = Buffer.from(JSON.stringify({ id, op, ...args }), 'utf8')
    const head = Buffer.alloc(4)
    head.writeUInt32BE(body.length)
    return new Promise<T>((resolve, reject) => {
      const timer = wait ? setTimeout(() => (this.waiting.delete(id), reject(new LinkError('timeout', 'Simple Budget took too long to answer.'))), wait) : undefined
      this.waiting.set(id, { resolve: resolve as (v: unknown) => void, reject, timer })
      this.socket.write(Buffer.concat([head, body]))
    })
  }

  close() {
    this.socket.destroy()
  }
}

const tokenId = (profileId: string) => `budget-${profileId}`
export const isBudgetProfile = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z0-9-]{1,56}$/.test(s)
/** A Simple Budget table name: it becomes a table in the engine's `budget` catalog. */
/** A dashboard's id in Simple Budget (as dashboard packages have them). */
export const isBudgetDashboardId = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9-]{7,63}$/.test(s)
/** A chart's id on a Simple Budget dashboard. */
export const isBudgetTileId = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(s)
/** A chart's own filters as the renderer sends them (Simple Budget checks the names and dates itself). */
export const isBudgetFilters = (f: unknown): boolean => {
  if (!f || typeof f !== 'object' || Array.isArray(f)) return false
  const { accounts, categories, range, ...rest } = f as Record<string, unknown>
  const names = (v: unknown) => v === undefined || (Array.isArray(v) && v.length <= 500 && v.every((x) => typeof x === 'string' && x.length <= 100))
  return !Object.keys(rest).length && names(accounts) && names(categories) && (range === undefined || range === null || (typeof range === 'string' && range.length <= 30))
}
export const isBudgetDataset = (s: unknown): s is string => typeof s === 'string' && /^[a-z][a-z0-9_]{0,59}$/.test(s)
const isProfileId = isBudgetProfile

/** A live link to Simple Budget for one profile. */
export class BudgetLink {
  private conn: Connection | null = null
  hello: Hello | null = null
  /** Simple Budget changed tables this link subscribed to: name → fingerprint. */
  onChanged: (fingerprints: Record<string, string>) => void = () => {}
  /** The link closed: Simple Budget quit or locked (`locked`), or the person disconnected Simple Viz (`revoked`). */
  onClosed: (why: 'closed' | 'locked' | 'revoked') => void = () => {}

  /**
   * Connects to the profile `profileId` with its stored token, or, without one (or with `pair`), asks the person in
   * Simple Budget. Resolves once connected; rejects with a LinkError (`unavailable`, `locked`, `denied`,
   * `other_profile`, `unauthorized`, `busy`…).
   */
  async connect(profileId: string | null, opts: { pair?: boolean } = {}): Promise<Hello> {
    this.close()
    const known = profileId && isProfileId(profileId) ? await creds.getPassword(tokenId(profileId)) : undefined
    const tries: { profileId?: string; token?: string }[] = known ? [{ profileId: profileId!, token: known }] : []
    // A new connection first tries every profile already paired, so connecting again never asks twice.
    if (!profileId) for (const id of await creds.idsWithPrefix('budget-')) tries.push({ profileId: id.slice(7), token: await creds.getPassword(id) })
    for (const t of tries.filter((t) => t.token)) {
      try {
        return await this.open(t)
      } catch (e) {
        if (!(e instanceof LinkError)) throw e
        if (e.code === 'unauthorized') await creds.setPassword(tokenId(t.profileId!), null)
        else if (e.code !== 'other_profile' || profileId) throw e
      }
    }
    if (profileId && !opts.pair) throw new LinkError('unauthorized', 'Simple Viz isn’t connected to this Simple Budget profile. Connect it again.')
    return this.open({})
  }

  private async open(t: { profileId?: string; token?: string }): Promise<Hello> {
    const conn = await Connection.open()
    try {
      const h = await conn.request<Hello & { token?: string }>('hello', { client: 'Simple Viz', version: app.getVersion(), protocol: PROTOCOL, scopes: ['read', 'dashboards'], ...t }, t.token ? 60_000 : 0)
      if (!isProfileId(h.profileId)) throw new LinkError('invalid', 'Simple Budget sent an invalid profile.')
      if (h.token) await creds.setPassword(tokenId(h.profileId), h.token)
      this.conn = conn
      this.hello = { profileId: h.profileId, profileLabel: String(h.profileLabel), scopes: h.scopes, appVersion: String(h.appVersion) }
      conn.onEvent = (e) => {
        if (e.event === 'changed' && e.datasets && typeof e.datasets === 'object') this.onChanged(e.datasets as Record<string, string>)
        if (e.event === 'locked' || e.event === 'revoked') this.closedBy = e.event
        if (e.event === 'revoked') void creds.setPassword(tokenId(h.profileId), null)
      }
      conn.onClose = () => {
        if (this.conn !== conn) return
        this.conn = null
        this.onClosed(this.closedBy ?? 'closed')
        this.closedBy = null
      }
      return this.hello
    } catch (e) {
      conn.close()
      throw e
    }
  }

  private closedBy: 'locked' | 'revoked' | null = null

  get connected() {
    return this.conn !== null
  }

  private need(): Connection {
    if (!this.conn) throw new LinkError('unavailable', 'Simple Viz isn’t connected to Simple Budget.')
    return this.conn
  }

  describe(): Promise<Describe> {
    return this.need().request<Describe>('describe')
  }

  /** A whole table, read page by page. */
  async read(dataset: string): Promise<Table> {
    const first = await this.need().request<Table & { total: number }>('read', { dataset, offset: 0, limit: PAGE })
    const rows = first.rows
    while (rows.length < first.total) {
      const next = await this.need().request<Table & { total: number }>('read', { dataset, offset: rows.length, limit: PAGE })
      // The table changed between pages: start again, so every row comes from the same version.
      if (next.fingerprint !== first.fingerprint) return this.read(dataset)
      if (!next.rows.length) break
      rows.push(...next.rows)
    }
    return { columns: first.columns, rows, fingerprint: first.fingerprint }
  }

  /** Simple Budget's dashboards: list, get or put (publish); native and convert: its own (chart builder) ones. Needs the `dashboards` scope. */
  dashboards<T>(op: 'list' | 'get' | 'put' | 'native' | 'convert', args: Record<string, unknown> = {}): Promise<T> {
    return this.need().request<T>(`dashboards.${op}`, args)
  }

  subscribe(datasets: string[]): Promise<unknown> {
    return this.need().request('subscribe', { datasets })
  }

  close() {
    const c = this.conn
    this.conn = null
    c?.close()
  }
}
