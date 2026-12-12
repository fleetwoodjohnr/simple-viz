// Spreadsheet → typed columns, for loading into DuckDB. Written for Simple Viz (the rest of this folder is copied from
// Simple Cell, see README.md). Values are the ones saved in the file: nothing is recalculated and no macro ever runs.

import { Workbook, type Sheet } from './model/workbook'
import { CellError, type Area, type Scalar } from 'simple-viz-to-budget-core/values'
import { isDateFormat, formatValue } from 'simple-viz-to-budget-core/numfmt/format'
import { serialToDate, timeParts } from 'simple-viz-to-budget-core/numfmt/dates'
import { colName, parseArea } from './refs'
import { readXlsx } from './formats/xlsx/read'
import { readOds } from './formats/ods/read'
import { importXml2003 } from './formats/xml2003'
import { importXls } from './formats/xls'
import { importXlsb } from './formats/xlsb'

export type SheetFormat = 'xlsx' | 'xls' | 'xlsb' | 'ods' | 'xml2003'
export type ColumnType = 'BOOLEAN' | 'BIGINT' | 'DOUBLE' | 'VARCHAR' | 'DATE' | 'TIMESTAMP'

export interface SheetColumn {
  name: string
  type: ColumnType
  /** DATE: days since 1970-01-01. TIMESTAMP: ms since 1970-01-01 (UTC wall time). */
  values: (boolean | number | string | null)[]
}

export interface SheetTable {
  columns: SheetColumn[]
  rowCount: number
  /** Cells holding errors (#N/A, #DIV/0!…), loaded as NULL. */
  errorCells: number
}

export interface SheetTableRef {
  ref: string
  /** detected: a table found inside a sheet that has titles, notes or several tables (Tableau's Data Interpreter). */
  kind: 'sheet' | 'table' | 'name' | 'detected'
  rows: number
  columns: number
  /** detected: the sheet it was found in. */
  sheet?: string
}

export function readWorkbook(bytes: Uint8Array, format: SheetFormat): Workbook {
  if (format === 'xlsx') return readXlsx(bytes, { keepSpillValues: true }).workbook
  if (format === 'ods') return readOds(bytes).workbook
  if (format === 'xls') return importXls(bytes).workbook
  if (format === 'xlsb') return importXlsb(bytes).workbook
  return importXml2003(bytes).workbook
}

/** Everything in a workbook that can become a table: sheets, Excel tables, and named ranges. */
export function listTables(wb: Workbook): SheetTableRef[] {
  const out: SheetTableRef[] = []
  for (const s of wb.sheets) {
    const a = usedArea(s)
    if (!a) continue
    out.push({ ref: s.name, kind: 'sheet', rows: a.r1 - a.r0, columns: a.c1 - a.c0 + 1 })
    // Tables inside a messy sheet (a title above, notes below, several tables): offered as cell ranges.
    const blocks = findTables(s)
    const whole = blocks.length === 1 && blocks[0].r0 === a.r0 && blocks[0].c0 === a.c0 && blocks[0].r1 === a.r1 && blocks[0].c1 === a.c1
    if (!whole) for (const b of blocks) out.push({ ref: `${/^[A-Za-z_]\w*$/.test(s.name) ? s.name : `'${s.name.replace(/'/g, "''")}'`}!${colName(b.c0)}${b.r0 + 1}:${colName(b.c1)}${b.r1 + 1}`, kind: 'detected', rows: b.r1 - b.r0 - (groupHeader(s, b) ? 1 : 0), columns: b.c1 - b.c0 + 1, sheet: s.name })
  }
  for (const t of wb.tables) out.push({ ref: t.displayName || t.name, kind: 'table', rows: t.area.r1 - t.area.r0 - (t.totalsRow ? 1 : 0), columns: t.area.c1 - t.area.c0 + 1 })
  for (const n of wb.names) {
    if (n.name.startsWith('_xlnm.') || n.scope !== null) continue
    const r = resolveRange(wb, n.text)
    if (r) out.push({ ref: n.name, kind: 'name', rows: r.area.r1 - r.area.r0, columns: r.area.c1 - r.area.c0 + 1 })
  }
  return out
}

/**
 * The tables in a sheet, as Tableau's Data Interpreter finds them: runs of rows separated by blank rows; in each,
 * leading rows with a single cell (titles) and trailing ones (notes, sources) are left out, and the header is the
 * first row with text in most of the table's columns, with the row of group labels above it if there is one (see
 * groupHeader). Runs of fewer than two columns or two rows aren't tables.
 * Sheets over a million cells aren't searched.
 */
export function findTables(s: Sheet): Area[] {
  const u = s.used()
  if (u.r < 0 || (u.r + 1) * (u.c + 1) > 1_000_000) return []
  // Each row's filled cells: column → whether it holds text.
  const cells = new Map<number, Map<number, boolean>>()
  s.forEachIn({ sheet: s.id, r0: 0, c0: 0, r1: u.r, c1: u.c }, (r, c, cell) => {
    if (cell.v === null || cell.v === '') return
    const row = cells.get(r) ?? new Map<number, boolean>()
    row.set(c, typeof cell.v === 'string')
    cells.set(r, row)
  })
  const out: Area[] = []
  // A run of rows within columns [a, b]: titles and notes trimmed, the header found, or more rows of the table above.
  const flush = (runAll: number[], a: number, b: number, prevOf: (c0: number, c1: number) => Area | undefined) => {
    const inCols = (r: number) => [...(cells.get(r) ?? new Map()).entries()].filter(([c]) => c >= a && c <= b)
    const run = runAll.filter((r) => inCols(r).length > 0)
    let lo = 0
    let hi = run.length - 1
    while (lo <= hi && inCols(run[lo]).length < 2) lo++
    while (hi >= lo && inCols(run[hi]).length < 2) hi--
    if (hi < lo) return
    const body = run.slice(lo, hi + 1)
    const cols = body.flatMap((r) => inCols(r).map(([c]) => c))
    const c0 = Math.min(...cols)
    const c1 = Math.max(...cols)
    // The header: the first row whose cells are text across most of the width.
    const width = c1 - c0 + 1
    const head = body.findIndex((r) => inCols(r).filter(([, t]) => t).length >= Math.max(2, Math.ceil(width * 0.6)))
    // Rows after an empty row, with no header of their own and within the previous table's columns, continue it.
    const prev = prevOf(c0, c1)
    if (prev && head < 0 && body[0] - prev.r1 <= 3) {
      prev.r1 = body[body.length - 1]
      return
    }
    let start = head >= 0 ? body[head] : body[0]
    if (c1 - c0 < 1 || body[body.length - 1] - start < 1) return
    // A row of group labels right above the header belongs to it.
    if (head >= 0 && inCols(start - 1).length && groupHeader(s, { sheet: s.id, r0: start - 1, c0, r1: body[body.length - 1], c1 })) start--
    out.push({ sheet: s.id, r0: start, c0, r1: body[body.length - 1], c1 })
  }
  // Runs of rows separated by empty rows; within a run, tables side by side separated by empty columns.
  const split = (run: number[]) => {
    const used = [...new Set(run.flatMap((r) => [...cells.get(r)!.keys()]))].sort((x, y) => x - y)
    const groups: [number, number][] = []
    for (const c of used) {
      const g = groups[groups.length - 1]
      if (g && c === g[1] + 1) g[1] = c
      else groups.push([c, c])
    }
    // Single columns beside a table (labels, notes) aren't tables of their own: only split when every part is wide.
    const parts = groups.length > 1 && groups.every(([x, y]) => y > x) ? groups : [[used[0], used[used.length - 1]] as [number, number]]
    for (const [a, b] of parts) flush(run, a, b, (c0, c1) => [...out].reverse().find((p) => c0 >= p.c0 && c1 <= p.c1))
  }
  let run: number[] = []
  for (let r = 0; r <= u.r; r++) {
    if (cells.has(r)) run.push(r)
    else if (run.length) (split(run), (run = []))
  }
  if (run.length) split(run)
  return out.sort((x, y) => x.r0 - y.r0 || x.c0 - y.c0)
}

/**
 * A header over two rows — groups such as a year above “Sales | Profit” — at the top of `area`: for each column, the
 * column of the group label above it (-1: none), or null when the first row is an ordinary header. The second row is
 * all text and names more columns than the first, under it comes data, and a label covers the columns it is merged
 * over, or else the ones up to the next label. One label over every column is a title, not a group.
 */
export function groupHeader(s: Sheet, area: Area): number[] | null {
  if (area.r1 < area.r0 + 2) return null
  const at = (r: number, i: number) => {
    const v = s.get(r, area.c0 + i)?.v
    return v === null || v === undefined || v === '' || v instanceof CellError ? null : v
  }
  const cols = Array.from({ length: area.c1 - area.c0 + 1 }, (_, i) => i)
  const sub = cols.filter((i) => at(area.r0 + 1, i) !== null)
  const top = cols.filter((i) => at(area.r0, i) !== null)
  if (sub.length < Math.max(2, Math.ceil(cols.length * 0.6)) || sub.some((i) => typeof at(area.r0 + 1, i) !== 'string')) return null
  if (!top.length || top.length >= sub.length || top.some((i) => !sub.includes(i))) return null
  // ponytail: a table of nothing but text keeps its first row as the header; needs a value that isn't text under the names.
  if (!sub.some((i) => at(area.r0 + 2, i) !== null && typeof at(area.r0 + 2, i) !== 'string')) return null
  const group = cols.map(() => -1)
  for (const i of top) {
    const m = s.mergeAt(area.r0, area.c0 + i)
    const end = m ? m.c1 - area.c0 : Math.min(...top.filter((j) => j > i), cols.length) - 1
    for (let j = i; j <= end && j < cols.length; j++) if (m || j === i || at(area.r0 + 1, j) !== null) group[j] = i
  }
  if (top.length === 1 && sub.every((j) => group[j] === top[0])) return null
  return top.some((i) => group.filter((g) => g === i).length > 1) ? group : null
}

function usedArea(s: Sheet): Area | null {
  const u = s.used()
  if (u.r < 0) return null
  let r0 = Infinity
  let c0 = Infinity
  s.forEachIn({ sheet: s.id, r0: 0, c0: 0, r1: u.r, c1: u.c }, (r, c, cell) => {
    if (cell.v === null || cell.v === '') return
    if (r < r0) r0 = r
    if (c < c0) c0 = c
  })
  return r0 === Infinity ? null : { sheet: s.id, r0, c0, r1: u.r, c1: u.c }
}

function resolveRange(wb: Workbook, text: string): { sheet: Sheet; area: Area } | null {
  const m = /^(?:'((?:[^']|'')+)'|([^!]+))!(.+)$/.exec(text.replace(/^=/, '').trim())
  if (!m) return null
  const sheet = wb.sheetByName((m[1] ?? m[2]).replace(/''/g, "'"))
  const area = sheet && parseArea(m[3].replace(/\$/g, ''))
  return sheet && area ? { sheet, area } : null
}

/** Which cells `ref` means: a sheet name, a table name, a defined name, or `Sheet!A1:D20`. Default: the first sheet. */
export function resolveRef(wb: Workbook, ref: string | undefined): { sheet: Sheet; area: Area; header: boolean | null; totals: boolean } {
  if (!ref) {
    const sheet = wb.sheets.find((s) => usedArea(s)) ?? wb.sheets[0]
    if (!sheet) throw new Error('The workbook has no sheets.')
    return { sheet, area: usedArea(sheet) ?? { sheet: sheet.id, r0: 0, c0: 0, r1: -1, c1: -1 }, header: null, totals: false }
  }
  const t = wb.tableByName(ref)
  if (t) return { sheet: wb.sheetById(t.sheet)!, area: t.area, header: t.headerRow, totals: t.totalsRow }
  const sheet = wb.sheetByName(ref)
  if (sheet) return { sheet, area: usedArea(sheet) ?? { sheet: sheet.id, r0: 0, c0: 0, r1: -1, c1: -1 }, header: null, totals: false }
  const name = wb.names.find((n) => n.scope === null && n.name.toLowerCase() === ref.toLowerCase())
  const range = resolveRange(wb, name ? name.text : ref)
  if (range) return { ...range, header: null, totals: false }
  throw new Error(`“${ref}” is not a sheet, table or range in this workbook.`)
}

/** Reads cells as a table: the first row names the columns (unless header is false); types come from every row. */
export function tableRows(wb: Workbook, ref: string | undefined, header = true): SheetTable {
  const { sheet, area, header: tableHeader, totals } = resolveRef(wb, ref)
  const hasHeader = tableHeader ?? header
  const r1 = totals ? area.r1 - 1 : area.r1
  const width = area.c1 - area.c0 + 1
  if (width <= 0 || r1 < area.r0) return { columns: [], rowCount: 0, errorCells: 0 }
  const fmt = (s: number | undefined) => wb.styles.get(s).numFmt

  // Column names: header text, or F1, F2… (Excel's convention); blanks and duplicates get unique names.
  const names: string[] = []
  const used = new Set<string>()
  const text = (r: number, i: number) => {
    const v = sheet.get(r, area.c0 + i)?.v
    return v === null || v === undefined || v instanceof CellError ? '' : String(typeof v === 'number' ? formatValue(v, fmt(sheet.get(r, area.c0 + i)?.s), wb.date1904, 255).text : v).trim()
  }
  // A header over two rows: “2023” above “Sales” names the column “2023 Sales”.
  const groups = hasHeader && tableHeader === null ? groupHeader(sheet, { ...area, r1 }) : null
  for (let i = 0; i < width; i++) {
    let n = !hasHeader ? '' : groups ? `${groups[i] >= 0 ? text(area.r0, groups[i]) : ''} ${text(area.r0 + 1, i)}`.trim() : text(area.r0, i)
    if (!n) n = `F${i + 1}`
    let unique = n
    for (let k = 2; used.has(unique.toLowerCase()); k++) unique = `${n}_${k}`
    used.add(unique.toLowerCase())
    names.push(unique)
  }

  // Raw cells, skipping rows that are entirely empty.
  const start = hasHeader ? area.r0 + (groups ? 2 : 1) : area.r0
  const raw: { v: Scalar; f?: string }[][] = names.map(() => [])
  let errorCells = 0
  for (let r = start; r <= r1; r++) {
    let any = false
    const row: { v: Scalar; f?: string }[] = []
    for (let i = 0; i < width; i++) {
      const cell = sheet.get(r, area.c0 + i)
      let v: Scalar = cell?.v ?? null
      if (v instanceof CellError) {
        errorCells++
        v = null
      }
      if (v === '') v = null
      if (v !== null) any = true
      row.push({ v, f: cell?.s ? fmt(cell.s) : undefined })
    }
    if (any) row.forEach((x, i) => raw[i].push(x))
  }

  const columns = names.map((name, i) => toColumn(name, raw[i], wb.date1904))
  return { columns, rowCount: raw[0]?.length ?? 0, errorCells }
}

const DAY_MS = 86_400_000

function toColumn(name: string, cells: { v: Scalar; f?: string }[], date1904: boolean): SheetColumn {
  let bools = 0
  let nums = 0
  let ints = 0
  let dates = 0
  let times = 0
  let texts = 0
  for (const { v, f } of cells) {
    if (v === null) continue
    if (typeof v === 'boolean') bools++
    else if (typeof v === 'number') {
      nums++
      if (Number.isSafeInteger(v)) ints++
      if (isDateFormat(f)) {
        dates++
        if (v % 1 !== 0) times++
      }
    } else texts++
  }
  const filled = bools + nums + texts
  let type: ColumnType = 'VARCHAR'
  if (filled === 0) type = 'VARCHAR'
  else if (bools === filled) type = 'BOOLEAN'
  else if (nums === filled && dates === filled) type = times ? 'TIMESTAMP' : 'DATE'
  else if (nums === filled) type = ints === filled ? 'BIGINT' : 'DOUBLE'

  const values = cells.map(({ v, f }) => {
    if (v === null) return null
    switch (type) {
      case 'BOOLEAN':
      case 'BIGINT':
      case 'DOUBLE':
        return v as boolean | number
      case 'DATE':
      case 'TIMESTAMP': {
        const n = v as number
        const { y, m, d } = serialToDate(n, date1904)
        const day = Date.UTC(y, m - 1, d)
        if (type === 'DATE') return Math.round(day / DAY_MS)
        const t = timeParts(n)
        return day + ((t.h * 60 + t.mi) * 60 + t.s) * 1000 + t.ms
      }
      default:
        return typeof v === 'number' ? formatValue(v, f, date1904, 255).text : String(v)
    }
  })
  return { name, type, values }
}

export { Workbook }
