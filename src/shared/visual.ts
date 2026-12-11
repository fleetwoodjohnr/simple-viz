// Simple Visual files (.svisual, docs/SIMPLE_VISUAL_FORMAT.md): a chart's finished rows, shared with Simple Budget.
// Read as a data source (one table, its columns typed as the file says); written for a chart published to Simple
// Budget. The main process checks a file again before writing it.

import type { ChartOptions, Encodings } from './charts'

type Shape = Pick<ChartOptions, 'stack' | 'horizontal' | 'donut'>

export const VISUAL_MAX_BYTES = 5 * 1024 * 1024
const MAX_COLUMNS = 50
const MAX_ROWS = 10_000
const MAX_TEXT = 1_000

export type VisualCell = string | number | boolean | null
export interface VisualColumn {
  name: string
  role: 'dimension' | 'measure'
  type: 'text' | 'number' | 'date' | 'datetime' | 'boolean'
  grain?: 'day' | 'week' | 'month' | 'quarter' | 'year'
  format?: 'number' | 'currency' | 'percent'
  currency?: string
}
export interface Visual {
  format: 'simple-visual'
  version: 1
  title: string
  chart: string
  source?: { app: string; appVersion: string }
  updatedAt?: string
  columns: VisualColumn[]
  rows: VisualCell[][]
}

const TYPES = ['text', 'number', 'date', 'datetime', 'boolean']
const GRAINS = ['day', 'week', 'month', 'quarter', 'year']
const FORMATS = ['number', 'currency', 'percent']
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s)
const isStamp = (s: string) => s.length <= 40 && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/i.test(s) && !Number.isNaN(Date.parse(s))

class VisualError extends Error {}
const bad = (m: string): never => {
  throw new VisualError(`This isn’t a Simple Visual file Simple Viz can read: ${m}.`)
}
const text = (s: unknown, max: number, what: string): string => (typeof s === 'string' && [...s].length <= max && !CONTROL.test(s) ? s : bad(`${what} is missing, too long or has control characters`))
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Checks a file's text against the format and returns only the fields it defines. */
export function parseVisual(json: string): Visual {
  if (json.length > VISUAL_MAX_BYTES) bad('it’s larger than 5 MB')
  let v: unknown
  try {
    v = JSON.parse(json)
  } catch {
    bad('it isn’t a valid chart file')
  }
  if (!isObj(v) || v.format !== 'simple-visual') return bad('it isn’t marked as one')
  if (typeof v.version === 'number' && v.version > 1) throw new VisualError('This chart file was made by a newer version of Simple Budget or Simple Viz. Update Simple Viz to read it.')
  if (v.version !== 1) bad('its version is unknown')
  const title = text(v.title, 200, 'the title')
  const chart = typeof v.chart === 'string' && /^[a-z-]{1,40}$/.test(v.chart) ? v.chart : bad('the chart type isn’t valid')
  let source: Visual['source']
  if (v.source !== undefined) {
    if (!isObj(v.source)) bad('the source isn’t valid')
    const s = v.source as Record<string, unknown>
    source = { app: text(s.app, 100, 'the app name'), appVersion: s.appVersion === undefined ? '' : text(s.appVersion, 40, 'the app version') }
  }
  if (v.updatedAt !== undefined && !(typeof v.updatedAt === 'string' && isStamp(v.updatedAt))) bad('the update time isn’t a valid time')
  if (!Array.isArray(v.columns) || !v.columns.length || v.columns.length > MAX_COLUMNS) bad(`it has to have 1 to ${MAX_COLUMNS} columns`)
  const names = new Set<string>()
  const columns = (v.columns as unknown[]).map((c): VisualColumn => {
    if (!isObj(c)) return bad('a column isn’t valid')
    const name = text(c.name, 200, 'a column name')
    if (!name) bad('a column has no name')
    if (names.has(name.toLowerCase())) bad(`two columns are named ${name}`)
    names.add(name.toLowerCase())
    if (c.role !== 'dimension' && c.role !== 'measure') bad(`column ${name} has an unknown role`)
    if (!TYPES.includes(c.type as string) || (c.role === 'measure' && c.type !== 'number')) bad(`column ${name} has an unknown or wrong type`)
    if (c.grain !== undefined && (c.type !== 'date' || !GRAINS.includes(c.grain as string))) bad(`column ${name} has an unknown date grain`)
    if (c.format !== undefined && (c.type !== 'number' || !FORMATS.includes(c.format as string))) bad(`column ${name} has an unknown number format`)
    if (c.currency !== undefined && !(typeof c.currency === 'string' && /^[A-Z]{3}$/.test(c.currency))) bad(`column ${name} has an unknown currency`)
    return { name, role: c.role as VisualColumn['role'], type: c.type as VisualColumn['type'], ...(c.grain ? { grain: c.grain as VisualColumn['grain'] } : {}), ...(c.format ? { format: c.format as VisualColumn['format'] } : {}), ...(c.currency ? { currency: c.currency as string } : {}) }
  })
  if (!Array.isArray(v.rows) || v.rows.length > MAX_ROWS) bad(`it has more than ${MAX_ROWS} rows`)
  const rows = (v.rows as unknown[]).map((row) => {
    if (!Array.isArray(row) || row.length !== columns.length) return bad('a row doesn’t have one value per column')
    return row.map((x, i): VisualCell => {
      const c = columns[i]
      const ok =
        x === null ||
        (c.type === 'number' && typeof x === 'number' && Number.isFinite(x)) ||
        (c.type === 'boolean' && typeof x === 'boolean') ||
        (c.type === 'text' && typeof x === 'string' && [...x].length <= MAX_TEXT) ||
        (c.type === 'date' && typeof x === 'string' && isDate(x)) ||
        (c.type === 'datetime' && typeof x === 'string' && isStamp(x))
      return ok ? (x as VisualCell) : bad(`a value in column ${c.name} doesn’t match its type`)
    })
  })
  return { format: 'simple-visual', version: 1, title, chart, ...(source ? { source } : {}), ...(v.updatedAt ? { updatedAt: v.updatedAt as string } : {}), columns, rows }
}

/** A file's rows as typed columns for the engine's appender: DATE in days, TIMESTAMP in milliseconds. */
export function visualTable(v: Visual) {
  const type = { text: 'VARCHAR', number: 'DOUBLE', date: 'DATE', datetime: 'TIMESTAMP', boolean: 'BOOLEAN' } as const
  return {
    rowCount: v.rows.length,
    columns: v.columns.map((c, i) => ({
      name: c.name,
      type: type[c.type],
      values: v.rows.map((r) => {
        const x = r[i]
        if (x === null) return null
        if (c.type === 'date') return Math.floor(Date.parse(`${x as string}T00:00:00Z`) / 86_400_000)
        if (c.type === 'datetime') return Date.parse(x as string)
        return x
      })
    }))
  }
}

// ---------- chart types (the table in SIMPLE_VISUAL_FORMAT.md) ----------

/** A file's chart type as a Simple Viz chart type and options; anything else is a table. */
export function vizChart(chart: string): { type: string; options: Shape } {
  switch (chart) {
    case 'stacked-bar':
      return { type: 'bar', options: { stack: 'stacked' } }
    case 'horizontal-bar':
      return { type: 'bar', options: { horizontal: true } }
    case 'donut':
      return { type: 'pie', options: { donut: true } }
    case 'crosstab':
      return { type: 'crosstab', options: {} }
    case 'bar':
    case 'line':
    case 'area':
    case 'pie':
    case 'scatter':
    case 'heatmap':
    case 'treemap':
    case 'sankey':
    case 'waterfall':
    case 'calendar':
    case 'kpi':
    case 'gauge':
    case 'table':
      return { type: chart, options: {} }
    default:
      return { type: 'table', options: {} }
  }
}

/** A Simple Viz chart type as the file's chart type: the nearest one, or a table. */
export function fileChart(type: string, options: Shape): string {
  switch (type) {
    case 'bar':
      return options.horizontal ? 'horizontal-bar' : options.stack && options.stack !== 'none' ? 'stacked-bar' : 'bar'
    case 'pie':
      return options.donut ? 'donut' : 'pie'
    case 'combo':
    case 'pareto':
    case 'funnel':
    case 'histogram':
      return 'bar'
    case 'sparkline':
      return 'line'
    case 'sunburst':
      return 'treemap'
    case 'line':
    case 'area':
    case 'scatter':
    case 'heatmap':
    case 'treemap':
    case 'sankey':
    case 'waterfall':
    case 'calendar':
    case 'kpi':
    case 'gauge':
    case 'table':
    case 'crosstab':
      return type
    default:
      return 'table'
  }
}

/** A chart that draws a source read from a file: dimensions on the axis and color, measures as values. */
export function vizEncodings(v: Pick<Visual, 'columns'>, type: string): Encodings {
  const dims = v.columns.filter((c) => c.role === 'dimension')
  const measures = v.columns.filter((c) => c.role === 'measure')
  const dim = (c: VisualColumn) => ({ field: c.name, ...(c.type === 'date' ? { grain: c.grain ?? 'day' } : {}) })
  const sum = (c: VisualColumn) => ({ field: c.name, agg: 'sum' as const })
  if (type === 'table') return { x: v.columns.map((c) => ({ field: c.name })), y: [], detail: [], tooltip: [] }
  if (type === 'pie') return { x: [], y: measures.slice(0, 1).map(sum), color: dims[0] && dim(dims[0]), detail: [], tooltip: [] }
  if (type === 'treemap') return { x: [], y: [], size: measures[0] && sum(measures[0]), detail: dims.map(dim), tooltip: [] }
  if (type === 'heatmap') return { x: dims.slice(0, 1).map(dim), y: dims.slice(1, 2).map(dim), color: measures[0] && sum(measures[0]), detail: [], tooltip: [] }
  if (type === 'crosstab') return { x: dims.slice(1).map(dim), y: dims.slice(0, 1).map(dim), label: measures[0] && sum(measures[0]), detail: [], tooltip: [] }
  if (type === 'sankey') return { x: dims.map(dim), y: measures.slice(0, 1).map(sum), detail: [], tooltip: [] }
  return { x: dims.slice(0, 1).map(dim), y: measures.map(sum), color: dims[1] && dim(dims[1]), detail: [], tooltip: [] }
}
