// Keeps the open project's Simple Budget source live (docs/SIMPLE_SUITE_LINK.md): connects with the stored token,
// loads the tables the project uses into the engine, reloads only the ones Simple Budget says changed, and connects
// again when Simple Budget restarts or unlocks. Asking the person (pairing) happens only from Connect.

import { BudgetLink, LinkError, type BudgetDataset, type BudgetRelationship, type Hello } from './budget-link'
import type { EngineHost } from './engine-host'
import type { BudgetSource } from '../shared/project'

const RETRY_MS = 5000

const MESSAGES: Record<string, string> = {
  unavailable: 'Simple Budget isn’t running. Open it and unlock it to see this data.',
  locked: 'Simple Budget is locked. Unlock it to see this data.',
  unauthorized: 'Simple Budget no longer allows Simple Viz to read it. Choose Reconnect to ask again.',
  revoked: 'Simple Budget disconnected Simple Viz. Choose Reconnect to ask again.'
}

export class BudgetSources {
  private link = new BudgetLink()
  private source: BudgetSource | null = null
  private retry: NodeJS.Timeout | null = null
  /** Loads run one at a time, in order. */
  private queue: Promise<void> = Promise.resolve()

  constructor(private engine: EngineHost) {
    this.link.onChanged = (fps) => this.load(Object.keys(fps))
    this.link.onClosed = (why) => {
      if (!this.source) return
      this.status('error', why === 'closed' ? MESSAGES.unavailable : MESSAGES[why])
      if (why !== 'revoked') this.later()
    }
  }

  /** After every engine boot: the project's Simple Budget source (a project has one at most), or none. */
  start(s: BudgetSource | null) {
    if (this.retry) clearTimeout(this.retry)
    this.retry = null
    const same = s && this.source?.profileId === s.profileId && this.link.connected
    this.source = s
    if (!s) return this.link.close()
    // The engine started afresh, so its Simple Budget tables are gone: load them again.
    if (same) return this.load(s.tables.map((t) => t.ref!))
    void this.connect()
  }

  /** Reloads every table of the source (Refresh). */
  refresh() {
    if (!this.source) return
    if (this.link.connected) this.load(this.source.tables.map((t) => t.ref!))
    else void this.connect()
  }

  private async connect() {
    const s = this.source
    if (!s) return
    this.status('checking')
    try {
      const hello = await this.link.connect(s.profileId)
      if (this.source !== s) return
      if (hello.profileId !== s.profileId) throw new LinkError('other_profile', '')
      const refs = s.tables.map((t) => t.ref!)
      // Subscribed first, so a change during the first read is announced, not missed.
      await this.link.subscribe(refs)
      this.load(refs)
    } catch (e) {
      if (this.source !== s) return
      const code = e instanceof LinkError ? e.code : 'internal'
      this.status('error', code === 'other_profile' ? `Simple Budget has another profile open. Open “${s.profileLabel}” in Simple Budget to see this data.` : (MESSAGES[code] ?? (e as Error).message))
      if (code !== 'unauthorized') this.later()
    }
  }

  private later() {
    if (this.retry) clearTimeout(this.retry)
    this.retry = setTimeout(() => {
      this.retry = null
      void this.connect()
    }, RETRY_MS)
  }

  private load(refs: string[]) {
    const s = this.source
    if (!s) return
    const wanted = refs.filter((r) => s.tables.some((t) => t.ref === r))
    if (!wanted.length) return
    this.queue = this.queue.then(async () => {
      if (this.source !== s || !this.link.connected) return
      try {
        const tables = []
        for (const ref of wanted) tables.push({ ref, ...(await this.link.read(ref)) })
        await this.engine.request({ op: 'budgetLoad', sourceId: s.id, tables })
      } catch (e) {
        if (this.source === s) this.status('error', e instanceof LinkError ? (MESSAGES[e.code] ?? e.message) : (e as Error).message)
      }
    })
  }

  private status(state: 'checking' | 'error', error?: string) {
    if (this.source) void this.engine.request({ op: 'budgetStatus', sourceId: this.source.id, state, error }).catch(() => {})
  }

  stop() {
    this.start(null)
  }
}

/** Connect → Simple Budget: asks the person in Simple Budget (unless already paired) and lists the tables it offers. */
export async function pairWithBudget(): Promise<{ hello: Hello; datasets: BudgetDataset[]; relationships: BudgetRelationship[] }> {
  const link = new BudgetLink()
  try {
    const hello = await link.connect(null, { pair: true })
    const { datasets, relationships } = await link.describe()
    return { hello, datasets, relationships }
  } finally {
    link.close()
  }
}
