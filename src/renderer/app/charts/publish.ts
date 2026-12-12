// Charts published for Simple Budget (.svisual, docs/SIMPLE_VISUAL_FORMAT.md): run again and written a moment after
// their data or the project changes, and charts made from a file Simple Budget published.

import { plugin } from 'simple-viz-to-budget-core/charts/plugins'
import type { Chart } from 'simple-viz-to-budget-core/types/charts'
import { isBudgetSource } from '@/shared/project'
import { toVisual, type ResultColumn } from '@/shared/visual'
import { get, set, toast, useApp } from '../../state/store'
import * as E from '../../state/engine'
import * as P from '../../state/project'
import { compileChart } from 'simple-viz-to-budget-core/react/ChartView'

const MAX_ROWS = 10_000
const NUMERIC = /^(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT|UTINYINT|USMALLINT|UINTEGER|UBIGINT|UHUGEINT|FLOAT|DOUBLE|DECIMAL|REAL)/
const message = (e: unknown) => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
const base = (p: string) => p.split(/[\\/]/).pop()!

let version: string | null = null
let timer: ReturnType<typeof setTimeout> | undefined
const failing = new Set<string>()

/** Runs a chart the way the chart view does (without dashboard filters) and writes its file. */
async function write(c: Chart) {
  const { project, relations } = get()
  // A .svisual file holds a chart's rows; Simple Budget's data never leaves Simple Budget that way.
  if (project!.sources.some(isBudgetSource)) throw new Error('this project reads Simple Budget live, so its charts aren’t written to files.')
  const p = plugin(c.type)
  const q = compileChart(c, project!, relations, { maxMarks: p.wrap ? null : MAX_ROWS, mode: p.raw?.(c.enc) ? 'raw' : 'aggregate' })
  const sql = p.wrap ? p.wrap(q.sql, { bins: c.options.bins ?? 20, hasCat: q.fields.some((f) => f.kind === 'dim'), measures: q.fields.filter((f) => f.kind === 'measure').length, fields: q.fields }) : q.sql
  const r = await E.runQuery(sql, { limit: MAX_ROWS }).done
  let cols: ResultColumn[]
  let rows: unknown[][]
  if (p.wrap) {
    // Bins, box statistics and the like: the wrapped query's own columns.
    cols = r.columns.map((x) => ({ name: x.name, kind: NUMERIC.test(x.type) ? 'measure' : 'dim', type: x.type }))
    rows = r.rows
  } else {
    const pos = q.fields.map((f) => r.columns.findIndex((x) => x.name === f.key))
    // A dimension by its own name (its date grain is said apart); a measure by its title ("Sum of Sales").
    cols = q.fields.map((f) => ({ name: f.kind === 'dim' ? f.ref.label || f.ref.field : f.title, kind: f.kind, type: f.type, grain: f.ref.grain, format: f.ref.format }))
    rows = r.rows.map((row) => pos.map((i) => (i < 0 ? null : row[i])))
  }
  version ??= await window.simpleViz.appVersion()
  await window.simpleViz.visualWrite(c.publish!.path, JSON.stringify(toVisual(c, cols, rows, version)))
}

/** Writes every published chart (or one). A failing file is reported once, not on every change. */
export async function publishAll(only?: string) {
  const s = get()
  if (!s.project || !s.relations.length) return
  for (const c of s.project.charts.filter((x) => x.publish && (!only || x.id === only))) {
    try {
      await write(c)
      failing.delete(c.id)
    } catch (e) {
      if (!failing.has(c.id) || only) toast(`Couldn’t update ${base(c.publish!.path)} for Simple Budget: ${message(e)}`, 'error')
      failing.add(c.id)
      if (only) throw e
    }
  }
}

function publishSoon() {
  clearTimeout(timer)
  timer = setTimeout(() => void publishAll(), 2000)
}

useApp.subscribe((s, prev) => {
  if (!s.project?.charts.some((c) => c.publish)) return
  const p = prev.project
  if (s.dataVersion !== prev.dataVersion || s.relations !== prev.relations || s.project.charts !== p?.charts || s.project.calcs !== p?.calcs || s.project.params !== p?.params || s.project.models !== p?.models) publishSoon()
})

const setPublish = (id: string, publish: Chart['publish']) => P.edit((p) => ({ ...p, charts: p.charts.map((c) => (c.id === id ? { ...c, publish, updatedAt: Date.now() } : c)) }))

/** Where a .svisual publish (retired) is going instead. */
export const showLiveHint = () =>
  set({
    dialog: {
      kind: 'message',
      title: 'Replace with a live dashboard',
      body: 'Charts published as .svisual files are being retired. Add → Simple Budget (live) reads your budget directly, and a dashboard built on it goes to Simple Budget with Export → Publish to Simple Budget…, live and with its filters. Then stop publishing this file.'
    }
  })

/** Stops publishing a chart for Simple Budget (.svisual files are retired: none is published anew). */
export function stopPublishing(c: Chart) {
  setPublish(c.id, undefined)
  toast('No longer published for Simple Budget. The file stays where it is.', 'info')
}

