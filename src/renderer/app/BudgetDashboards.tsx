// Simple Budget's dashboards: publish one from here (it then runs in Simple Budget by itself) and open one back to edit.

import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { get, useApp } from '../state/store'
import * as P from '../state/project'
import type { BudgetDashboardSummary } from '@/shared/ipc-types'
import { Btn, Modal, Switch } from '../ui'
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
