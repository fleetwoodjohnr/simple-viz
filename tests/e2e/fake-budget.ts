// A stand-in for Simple Budget's side of the Simple Suite link (docs/SIMPLE_SUITE_LINK.md), for end-to-end tests:
// the same discovery file, frames, pairing, tables, change events, locking and revoking. Pairing is approved at once
// (Simple Budget asks a person; its own tests drive that dialog).
import { mkdtempSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'

type Row = unknown[]
interface Table {
  columns: { name: string; type: string; label: string }[]
  rows: Row[]
}

export class FakeBudget {
  readonly dir = mkdtempSync(path.join(tmpdir(), 'sv-suite-'))
  readonly profileId = '0b7c2c8e-1c2d-4c38-9a59-6d0f5c1f7e11'
  readonly token = 'fake-token-0123456789abcdefghijklmnopqrstuvwxyz'
  private server: net.Server | null = null
  private conns = new Set<{ socket: net.Socket; subs: Set<string>; authed: boolean }>()
  locked = false
  revoked = false
  /** Requests received, as "op dataset". */
  log: string[] = []
  /** Published dashboards: id → each revision's package (Simple Budget checks them with the shared core). */
  dashboards = new Map<string, { revision: number; savedBy: string; packages: Record<string, unknown>[]; resetViewers?: boolean }>()
  /** Its own dashboards' convert requests, as received (dashboard, tile, filters). */
  converts: { dashboard: unknown; tile: unknown; filters: unknown }[] = []
  /** Without `dashboards.native` and `dashboards.convert`, as Simple Budget 0.4.0: it closes the link when asked. */
  old = false
  tables: Record<string, Table> = {
    transactions: {
      columns: [
        { name: 'date', type: 'DATE', label: 'Date' },
        { name: 'merchant', type: 'VARCHAR', label: 'Merchant' },
        { name: 'status', type: 'VARCHAR', label: 'Status' },
        { name: 'spending', type: 'DECIMAL(18,2)', label: 'Spending' },
        { name: 'txn_id', type: 'BIGINT', label: 'Transaction id' },
        { name: 'account_id', type: 'VARCHAR', label: 'Account id' }
      ],
      rows: [
        ['2026-12-01', 'Zebra Cafe', 'Posted', 1_250, 1, 'card'],
        ['2026-12-02', 'Grocer', 'Posted', 8_399, 2, 'card'],
        ['2026-12-09', 'Zebra Cafe', 'Pending', 5_000, 3, 'card']
      ]
    },
    accounts: { columns: [{ name: 'id', type: 'VARCHAR', label: 'Account id' }, { name: 'balance', type: 'DECIMAL(18,2)', label: 'Balance' }], rows: [['card', 150_000]] }
  }

  private fp = (name: string) => `${name}:${JSON.stringify(this.tables[name].rows).length}:${this.tables[name].rows.length}`

  async start() {
    const endpoint = process.platform === 'win32' ? `\\\\.\\pipe\\sv-fake-budget-${process.pid}-${Date.now()}` : path.join(this.dir, 'simple-budget.sock')
    this.server = net.createServer((socket) => this.serve(socket))
    await new Promise<void>((r) => this.server!.listen(endpoint, r))
    writeFileSync(path.join(this.dir, 'simple-budget.json'), JSON.stringify({ protocol: 1, app: 'Simple Budget', appVersion: '0.4.0', endpoint, pid: process.pid }))
  }

  private serve(socket: net.Socket) {
    const c = { socket, subs: new Set<string>(), authed: false }
    this.conns.add(c)
    socket.on('close', () => this.conns.delete(c))
    socket.on('error', () => {})
    let buf = Buffer.alloc(0)
    socket.on('data', (d) => {
      buf = Buffer.concat([buf, Buffer.from(d)])
      while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32BE(0)) {
        const n = buf.readUInt32BE(0)
        const m = JSON.parse(buf.subarray(4, 4 + n).toString()) as { id: number; op: string; [k: string]: unknown }
        buf = buf.subarray(4 + n)
        this.handle(c, m)
      }
    })
  }

  private send(socket: net.Socket, v: unknown) {
    const body = Buffer.from(JSON.stringify(v))
    const head = Buffer.alloc(4)
    head.writeUInt32BE(body.length)
    socket.write(Buffer.concat([head, body]))
  }

  private handle(c: { socket: net.Socket; subs: Set<string>; authed: boolean }, m: { id: number; op: string; [k: string]: unknown }) {
    const ok = (result: unknown) => this.send(c.socket, { id: m.id, ok: true, result })
    const fail = (code: string, message: string) => this.send(c.socket, { id: m.id, ok: false, error: { code, message } })
    this.log.push(`${m.op}${m.dataset ? ` ${String(m.dataset)}` : ''}`)
    if (m.op === 'hello') {
      if (this.locked) return (fail('locked', 'Simple Budget is locked.'), c.socket.end())
      if (m.profileId && m.profileId !== this.profileId) return (fail('other_profile', 'Simple Budget has another profile open.'), c.socket.end())
      if (m.token && (m.token !== this.token || this.revoked)) return (fail('unauthorized', 'Simple Budget no longer knows this app.'), c.socket.end())
      c.authed = true
      if (!m.token) this.revoked = false
      return ok({ protocol: 1, appVersion: '0.4.0', profileId: this.profileId, profileLabel: 'Demo data', scopes: ['read', 'dashboards'], ...(m.token ? {} : { token: this.token }) })
    }
    if (!c.authed) return fail('unauthorized', 'Say hello first.')
    if (m.op === 'describe')
      return ok({ schemaHash: 'x', datasets: Object.entries(this.tables).map(([name, t]) => ({ name, label: name, about: `The ${name}.`, columns: t.columns })), relationships: [
          { from: ['transactions', 'account_id'], to: ['accounts', 'id'] },
          // The same tables again: a loop, left out of the model.
          { from: ['accounts', 'id'], to: ['transactions', 'account_id'] }
        ], calcs: [], pending: { include: true, reconcile: true } })
    if (m.op === 'read') {
      const t = this.tables[String(m.dataset)]
      if (!t) return fail('invalid', 'No such table.')
      const offset = Number(m.offset ?? 0)
      const limit = Number(m.limit ?? 10_000)
      return ok({ columns: t.columns, rows: t.rows.slice(offset, offset + limit), total: t.rows.length, fingerprint: this.fp(String(m.dataset)) })
    }
    if (m.op === 'dashboards.put') {
      const pkg = m.package as Record<string, unknown>
      const cur = this.dashboards.get(String(pkg.id))
      const base = (m.baseRevision as number | null) ?? 0
      if ((cur?.revision ?? 0) !== base) return ok({ conflict: { revision: cur?.revision ?? 0, updatedAt: '2026-12-12T10:00:00Z', savedBy: cur?.savedBy ?? '' } })
      const revision = base + 1
      this.dashboards.set(String(pkg.id), { revision, savedBy: 'Simple Viz', packages: [...(cur?.packages ?? []), { ...pkg, revision }], resetViewers: m.resetViewers === true })
      return ok({ revision, problems: [] })
    }
    if (m.op === 'dashboards.list')
      return ok([...this.dashboards].map(([id, d]) => ({ id, name: d.packages.at(-1)!.name, revision: d.revision, updatedAt: '2026-12-12T10:00:00Z', savedBy: d.savedBy, home: false })))
    if (m.op === 'dashboards.get') {
      const d = this.dashboards.get(String(m.dashboard))
      if (!d) return fail('not_found', 'That dashboard isn’t in Simple Budget.')
      return ok({ id: m.dashboard, name: d.packages.at(-1)!.name, revision: d.revision, updatedAt: '', savedBy: d.savedBy, home: false, body: JSON.stringify(d.packages.at(-1)) })
    }
    if ((m.op === 'dashboards.native' || m.op === 'dashboards.convert') && this.old) return void c.socket.destroy()
    if (m.op === 'dashboards.native')
      return ok({ dashboards: [{ id: 'overview', name: 'Overview', charts: [{ id: 't1', title: 'Spending by merchant', type: 'bar' }, { id: 't2', title: 'Balance', type: 'kpi' }] }], accounts: ['Card', 'Checking'], categories: ['Food', 'Uncategorized'], ranges: [{ id: 'this_month', label: 'This month' }] })
    if (m.op === 'dashboards.convert') {
      // As Simple Budget converts one of its dashboards, or one chart of it (filters become the charts' own).
      this.converts.push({ dashboard: m.dashboard, tile: m.tile ?? null, filters: m.filters ?? null })
      if (m.dashboard !== 'overview') return fail('invalid', 'Simple Budget has no such dashboard.')
      const f = (m.filters ?? {}) as { accounts?: string[] }
      const charts = [
        { id: 'c-t1', name: 'Spending by merchant', dataset: 'transactions', type: 'bar', enc: { x: [{ field: 'merchant' }], y: [{ field: 'spending', agg: 'sum' }], detail: [], tooltip: [] }, filters: f.accounts ? [{ id: 'accounts', field: 'account_id', op: 'in', values: f.accounts }] : [], options: {}, updatedAt: 1 },
        { id: 'c-t2', name: 'Balance', dataset: 'accounts', type: 'kpi', enc: { x: [], y: [{ field: 'balance', agg: 'sum' }], detail: [], tooltip: [] }, filters: [], options: {}, updatedAt: 1 }
      ].filter((c) => !m.tile || c.id === `c-${String(m.tile)}`)
      const items = charts.map((c, i) => ({ id: c.id.slice(2), kind: 'chart', chartId: c.id, showTitle: true, x: i * 600, y: 0, w: 600, h: 380 }))
      const pkg = { format: 'simple-viz-dashboard', schemaVersion: 1, id: crypto.randomUUID(), revision: 1, name: m.tile ? charts[0].name : 'Overview', createdAt: 1, updatedAt: 1, app: { name: 'Simple Budget', version: '0.5.0' }, engine: { version: '1.0.0', requires: '1.0.0' }, home: 'main', dashboards: [{ id: 'main', name: 'Overview', size: { mode: 'fit', w: 1200, h: 640 }, items, actions: [{ id: 'cross-filter', kind: 'filter', source: '*', target: '*' }], updatedAt: 1 }], charts, calcs: [], params: [], hierarchies: [], datasets: [], models: [], maps: [], requires: { source: 'simple-budget', tables: [...new Set(charts.map((c) => c.dataset))].map((name) => ({ name, columns: [] })) } }
      return ok({ body: JSON.stringify(pkg), report: [`“${m.tile ? charts[0].name : 'Net worth'}”: the comparison with another period has no equivalent and was left out.`] })
    }
    if (m.op === 'subscribe') {
      for (const d of (m.datasets as string[]) ?? []) c.subs.add(d)
      return ok({})
    }
    fail('invalid', 'Unknown request.')
  }

  /** Changes a table and announces it, as Simple Budget does after a sync or an edit. */
  change(name: string, rows: Row[]) {
    this.tables[name].rows = rows
    for (const c of this.conns) if (c.subs.has(name)) this.send(c.socket, { event: 'changed', datasets: { [name]: this.fp(name) } })
  }

  /** Someone changes a published dashboard in Simple Budget (a restore, a rename): a new revision. */
  touch(id: string, savedBy = 'Simple Budget') {
    const d = this.dashboards.get(id)!
    d.revision++
    d.savedBy = savedBy
    d.packages.push({ ...d.packages.at(-1)!, revision: d.revision })
  }

  lock() {
    this.locked = true
    for (const c of this.conns) (this.send(c.socket, { event: 'locked' }), c.socket.end())
  }

  unlock() {
    this.locked = false
  }

  revoke() {
    this.revoked = true
    for (const c of this.conns) (this.send(c.socket, { event: 'revoked' }), c.socket.end())
  }

  async stop() {
    for (const c of this.conns) c.socket.destroy()
    await new Promise<void>((r) => (this.server ? this.server.close(() => r()) : r()))
  }
}
