// Simple Budget's dashboards: publish one from here (it then runs in Simple Budget by itself), open one back to edit,
// or add its dashboards and charts to the project open here.

import { useEffect, useState } from 'react'
import { ChevronLeft, Loader2, Plus } from 'lucide-react'
import { useDash } from 'simple-viz-to-budget-core/react/store'
import { get, useApp } from '../state/store'
import * as P from '../state/project'
import type { BudgetDashboardSummary, BudgetFilters, BudgetNative } from '@/shared/ipc-types'
import { isBudgetSource } from '@/shared/project'
import { Btn, Field, Modal, Switch, inputCls } from '../ui'
import { close } from './Dialogs'

const ipcMessage = (e: unknown) => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

export function PublishBudgetDialog({ dashId }: { dashId: string }) {
  const project = useApp((s) => s.project)
  const dash = project?.dashboards.find((d) => d.id === dashId)
  const link = project?.budgetLinks?.[dashId]
  const [home, setHome] = useState(false)
  const [copy, setCopy] = useState(false)
  const [keep, setKeep] = useState(true)
  const [busy, setBusy] = useState(false)
  const [problems, setProblems] = useState<string[]>([])
  const [conflict, setConflict] = useState<{ revision: number; updatedAt: string; savedBy: string } | null>(null)

  const publish = async (o: { overwrite?: number; copy?: boolean } = {}) => {
    setBusy(true)
    setProblems([])
    const r = await P.publishToBudget(dashId, { home, copy: o.copy ?? copy, resetViewers: !keep, overwrite: o.overwrite })
    setBusy(false)
    if (!r) return close()
    if ('problems' in r) setProblems(r.problems)
    else setConflict(r.conflict)
  }

  if (conflict)
    return (
      <Modal
        open
        onOpenChange={(o) => !o && close()}
        title="This dashboard changed in Simple Budget"
        description={
          conflict.revision
            ? `Simple Budget has revision ${conflict.revision}, saved by ${conflict.savedBy} on ${new Date(conflict.updatedAt).toLocaleString()}, newer than the one this project was published from.`
            : 'It was deleted in Simple Budget since this project published it.'
        }
        width={520}
        footer={
          <>
            <Btn onClick={close}>Cancel</Btn>
            {conflict.revision > 0 && (
              <Btn onClick={() => (close(), void P.openBudgetDashboard(link!.dashboardId))} data-testid="budget-conflict-theirs">
                Open theirs
              </Btn>
            )}
            <Btn onClick={() => void publish({ copy: true })} disabled={busy} data-testid="budget-conflict-copy">
              Publish as a copy
            </Btn>
            <Btn variant="primary" onClick={() => void publish({ overwrite: conflict.revision })} disabled={busy} data-testid="budget-conflict-overwrite">
              {conflict.revision ? 'Overwrite' : 'Publish again'}
            </Btn>
          </>
        }
      >
        {problems.length > 0 && <Problems list={problems} />}
      </Modal>
    )

  return (
    <Modal
      open
      onOpenChange={(o) => !o && close()}
      title={`Publish “${dash?.name ?? ''}” to Simple Budget`}
      description="Simple Budget shows it by itself, live with its data, even without Simple Viz. Only the dashboard’s design is sent: charts, filters, calculations and the tables they read, never data."
      width={540}
      footer={
        <>
          <Btn onClick={close}>Cancel</Btn>
          <Btn variant="primary" disabled={busy} onClick={() => void publish()} data-testid="budget-publish-go">
            {busy && <Loader2 className="size-4 animate-spin" />} {link && !copy ? 'Update' : 'Publish'}
          </Btn>
        </>
      }
    >
      <div className="space-y-3 text-[13px]">
        {link && (
          <div className="flex items-center justify-between gap-3">
            <span>
              Publish as a new dashboard
              <span className="block text-[12px] text-text-3">Off: updates the one published before (revision {link.revision}).</span>
            </span>
            <Switch checked={copy} onChange={setCopy} label="Publish as a new dashboard" />
          </div>
        )}
        <div className="flex items-center justify-between gap-3">
          <span>
            Make it Simple Budget’s home page
            <span className="block text-[12px] text-text-3">Shown instead of the Overview dashboard.</span>
          </span>
          <Switch checked={home} onChange={setHome} label="Make it Simple Budget’s home page" />
        </div>
        <div className="flex items-center justify-between gap-3">
          <span>
            Keep what viewers chose
            <span className="block text-[12px] text-text-3">Their filters, page and parameter values in Simple Budget.</span>
          </span>
          <Switch checked={keep} onChange={setKeep} label="Keep what viewers chose" />
        </div>
        {problems.length > 0 && <Problems list={problems} />}
      </div>
    </Modal>
  )
}

function Problems({ list }: { list: string[] }) {
  return (
    <ul role="alert" className="select-text list-disc space-y-1 pl-4 text-[12.5px] text-danger" data-testid="budget-publish-problems">
      {list.map((p) => (
        <li key={p}>{p}</li>
      ))}
    </ul>
  )
}

export function OpenBudgetDialog() {
  const [list, setList] = useState<BudgetDashboardSummary[] | null>(null)
  const [label, setLabel] = useState('')
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    window.simpleViz.budgetDashboards(get().project?.sources.find((s) => s.kind === 'simple-budget')?.profileId ?? null).then(
      (r) => (setList(r.result), setLabel(r.profileLabel)),
      (e) => setError(ipcMessage(e))
    )
  }, [])
  return (
    <Modal open onOpenChange={(o) => !o && close()} title="Open from Simple Budget" description={label ? `Dashboards in “${label}”. Open one to change it, then publish it again.` : 'Simple Budget must be open and unlocked.'} width={480} footer={<Btn onClick={close}>Cancel</Btn>}>
      {error && (
        <p role="alert" className="select-text text-[13px] text-danger">
          {error}
        </p>
      )}
      {!list && !error && <Loader2 className="size-5 animate-spin text-text-3" />}
      {list && !list.length && <p className="text-[13px] text-text-2">No dashboards have been published to Simple Budget yet.</p>}
      {list && list.length > 0 && (
        <ul className="max-h-[50vh] overflow-y-auto rounded-lg border border-border">
          {list.map((d) => (
            <li key={d.id} className="border-b border-border last:border-0">
              <button className="w-full px-3 py-2 text-left hover:bg-hover" onClick={() => (close(), void P.openBudgetDashboard(d.id))} data-testid={`budget-open-${d.name}`}>
                <span className="text-[13px] font-medium">{d.name}</span>
                {d.home && <span className="text-[12px] text-text-3"> · home page</span>}
                <span className="block text-[12px] text-text-3">
                  Revision {d.revision} · {d.savedBy} · {new Date(d.updatedAt).toLocaleString()}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}

/**
 * Add from Simple Budget: its own dashboards (each as a new page, or one of its charts on the dashboard shown, with
 * filters chosen here) and those published to it (as new pages). Each add is a new copy, so a chart can be added
 * again with other filters; the dialog stays open for that.
 */
export function AddBudgetDialog() {
  const project = useApp((s) => s.project)
  const active = useDash((s) => s.active)
  const shown = project?.dashboards.find((d) => d.id === active) ?? project?.dashboards[0]
  const [native, setNative] = useState<BudgetNative | null>(null)
  const [nativeError, setNativeError] = useState<string | null>(null)
  const [published, setPublished] = useState<BudgetDashboardSummary[] | null>(null)
  const [label, setLabel] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [chart, setChart] = useState<{ dashboard: string; id: string; title: string } | null>(null)
  const [filters, setFilters] = useState<BudgetFilters>({})
  const [busy, setBusy] = useState(false)
  /** What the last add couldn't carry over or renamed: shown here, so the dialog stays open for the next add. */
  const [notes, setNotes] = useState<string[]>([])
  useEffect(() => {
    const profile = get().project?.sources.find(isBudgetSource)?.profileId ?? null
    // One after the other, so connecting asks Simple Budget once; and apart, because an older Simple Budget closes the
    // link when asked for its own dashboards, which mustn't hide those published to it.
    void window.simpleViz.budgetDashboards(profile).then(
      (r) => {
        setPublished(r.result)
        setLabel(r.profileLabel)
        return window.simpleViz.budgetNative(r.profileId).then(
          (n) => setNative(n.result),
          (e) => setNativeError(/closed/i.test(ipcMessage(e)) ? 'Update Simple Budget to add its own dashboards and charts here.' : ipcMessage(e))
        )
      },
      (e) => setError(ipcMessage(e))
    )
  }, [])
  const add = async (ref: Parameters<typeof P.addFromBudget>[0]) => {
    setBusy(true)
    setNotes([])
    setNotes((await P.addFromBudget(ref)) ?? [])
    setBusy(false)
  }
  const noted = notes.length > 0 && (
    <ul aria-label="Not carried over" className="mt-3 max-h-[20vh] list-disc space-y-1 overflow-y-auto pl-5 text-[12.5px] text-text-2" data-testid="budget-add-notes">
      {notes.map((m) => (
        <li key={m}>{m}</li>
      ))}
    </ul>
  )

  if (chart && native) {
    const pick = (key: 'accounts' | 'categories', v: string) => {
      const cur = filters[key] ?? []
      setFilters({ ...filters, [key]: cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v] })
    }
    const list = (key: 'accounts' | 'categories', title: string, all: string[]) => (
      <div role="group" aria-label={title}>
        <p className="mb-1 text-[12px] font-medium text-text-2">{title}</p>
        <div className="h-[200px] overflow-y-auto rounded-lg border border-border p-1.5">
          {all.map((v) => (
            <label key={v} className="flex items-center gap-2 rounded px-1.5 py-0.5 text-[12.5px] hover:bg-hover">
              <input type="checkbox" className="size-3.5 accent-[var(--accent)]" checked={filters[key]?.includes(v) ?? false} onChange={() => pick(key, v)} />
              <span className="truncate">{v}</span>
            </label>
          ))}
        </div>
        <p className="mt-1 text-[11.5px] text-text-3">None ticked: as on the Simple Budget dashboard.</p>
      </div>
    )
    return (
      <Modal
        open
        onOpenChange={(o) => !o && close()}
        title={`Add “${chart.title}”`}
        description={`${shown ? `It goes on “${shown.name}”` : 'It becomes a new page'}, with these filters as its own. You can add it again with other filters, and change them later in the chart’s Filters.`}
        width={600}
        footer={
          <>
            <Btn variant="ghost" onClick={() => (setNotes([]), setChart(null))}>
              <ChevronLeft className="size-4" /> Back
            </Btn>
            <Btn variant="primary" disabled={busy} onClick={() => void add({ native: chart.dashboard, tile: chart.id, filters })} data-testid="budget-add-chart-go">
              {busy && <Loader2 className="size-4 animate-spin" />} Add
            </Btn>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-3">
          {list('accounts', 'Accounts', native.accounts)}
          {list('categories', 'Categories', native.categories)}
        </div>
        <Field label="Dates">
          <select aria-label="Dates" className={inputCls} value={filters.range === undefined ? '' : (filters.range ?? 'own')} onChange={(e) => setFilters({ ...filters, range: e.target.value === '' ? undefined : e.target.value === 'own' ? null : e.target.value })}>
            <option value="">As on the Simple Budget dashboard</option>
            <option value="own">The chart’s own dates</option>
            {native.ranges.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        </Field>
        {noted}
      </Modal>
    )
  }

  const row = 'flex items-center gap-2 border-b border-border px-3 py-2 last:border-0'
  return (
    <Modal
      open
      onOpenChange={(o) => !o && close()}
      title="Add from Simple Budget"
      description={label ? `From “${label}”. A dashboard becomes a new page; a chart goes on ${shown ? `“${shown.name}”` : 'a new page'}. Each is a copy, live with Simple Budget’s data.` : 'Simple Budget must be open and unlocked.'}
      width={560}
      footer={<Btn onClick={close}>Close</Btn>}
    >
      {error && (
        <p role="alert" className="select-text text-[13px] text-danger">
          {error}
        </p>
      )}
      {!published && !error && <Loader2 className="size-5 animate-spin text-text-3" />}
      {published && (
        <div className="max-h-[55vh] space-y-3 overflow-y-auto">
          <section aria-label="Simple Budget dashboards">
            <h3 className="pb-1 text-[11px] font-semibold uppercase tracking-wide text-text-3">Simple Budget dashboards</h3>
            {nativeError && <p className="text-[12.5px] text-text-2">{nativeError}</p>}
            {!native && !nativeError && <Loader2 className="size-4 animate-spin text-text-3" />}
            {native && !native.dashboards.length && <p className="text-[12.5px] text-text-2">Simple Budget has no dashboards of its own yet.</p>}
            {native && native.dashboards.length > 0 && (
              <ul className="rounded-lg border border-border">
                {native.dashboards.map((d) => (
                  <li key={d.id} className="border-b border-border last:border-0">
                    <div className={row}>
                      <span className="flex-1 truncate text-[13px] font-medium">{d.name}</span>
                      <Btn size="sm" disabled={busy} onClick={() => void add({ native: d.id })} data-testid={`budget-add-page-${d.name}`}>
                        <Plus className="size-3.5" /> Add as page
                      </Btn>
                    </div>
                    <ul aria-label={`Charts on ${d.name}`} className="pb-1.5 pl-5 pr-3">
                      {d.charts.map((c) => (
                        <li key={c.id}>
                          <button className="w-full truncate rounded px-2 py-1 text-left text-[12.5px] text-text-2 hover:bg-hover hover:text-text" onClick={() => (setFilters({}), setNotes([]), setChart({ dashboard: d.id, id: c.id, title: c.title }))} data-testid={`budget-add-chart-${c.title}`}>
                            {c.title}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section aria-label="Published from Simple Viz">
            <h3 className="pb-1 text-[11px] font-semibold uppercase tracking-wide text-text-3">Published from Simple Viz</h3>
            {!published.length && <p className="text-[12.5px] text-text-2">None yet.</p>}
            {published.length > 0 && (
              <ul className="rounded-lg border border-border">
                {published.map((d) => (
                  <li key={d.id} className={row}>
                    <span className="flex-1 truncate text-[13px] font-medium">{d.name}</span>
                    <Btn size="sm" disabled={busy} onClick={() => void add({ published: d.id })}>
                      <Plus className="size-3.5" /> Add as page
                    </Btn>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
      {noted}
    </Modal>
  )
}
