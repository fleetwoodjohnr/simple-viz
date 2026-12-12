// Charts published for Simple Budget (.svisual, docs/SIMPLE_VISUAL_FORMAT.md): run again and written a moment after
// their data or the project changes, and charts made from a file Simple Budget published.

import { plugin } from 'simple-viz-to-budget-core/charts/plugins'
import { newId } from '@/core/project/sviz'
import type { Chart } from 'simple-viz-to-budget-core/types/charts'
import { isBudgetSource } from '@/shared/project'
import { parseVisual, toVisual, vizChart, vizEncodings, type ResultColumn } from '@/shared/visual'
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

/** Publishes a chart for Simple Budget (asking where), or stops publishing it. */
export async function togglePublish(c: Chart) {
  if (c.publish) {
    setPublish(c.id, undefined)
    return toast('No longer published for Simple Budget. The file stays where it is.', 'info')
  }
  try {
    const path = await window.simpleViz.visualPickTarget(c.name)
    if (!path) return
    // Writing a file this project reads would refresh it, and write it again, forever.
    if (get().project?.sources.some((s) => s.kind === 'file' && s.path === path)) return toast(`${base(path)} is data this project reads. Choose another file.`, 'error')
    setPublish(c.id, { path })
    await publishAll(c.id)
    set({
      dialog: {
        kind: 'message',
        title: 'Published for Simple Budget',
        body: `${base(path)} now holds this chart’s data, and Simple Viz writes it again whenever the data or the chart changes. In Simple Budget, edit a dashboard and choose From Simple Viz to show it.\n\nThe file isn’t encrypted: anyone who can open it can read the numbers in it. To stop, choose Stop publishing in the chart’s Export menu; the file stays until you delete it.`
      }
    })
  } catch (e) {
    toast(message(e), 'error')
  }
}

/** Adds a chart file Simple Budget published: its data as a source, and a chart drawn the way the file says. */
export async function addFromBudget(): Promise<string | null> {
  const [path] = await window.simpleViz.pickFiles({ name: 'Simple Visual (from Simple Budget)', extensions: ['svisual'] })
  if (!path) return null
  try {
    const v = parseVisual(new TextDecoder().decode((await window.simpleViz.readFile(path)).data))
    await P.addFiles([path])
    const src = [...(get().project?.sources ?? [])].reverse().find((s) => s.kind === 'file' && s.path === path)
    const dataset = src?.tables[0]?.alias
    if (!dataset) return null
    const { type, options } = vizChart(v.chart)
    const chart: Chart = { id: newId(), name: v.title || base(path).replace(/\.svisual$/i, ''), dataset, type, enc: vizEncodings(v, type), filters: [], options, updatedAt: Date.now() }
    P.edit((p) => ({ ...p, charts: [...p.charts, chart] }))
    return chart.id
  } catch (e) {
    toast(message(e), 'error')
    return null
  }
}
