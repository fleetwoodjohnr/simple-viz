// Simple Visual files (docs/SIMPLE_VISUAL_FORMAT.md). The sample files are the same in Simple Budget's repository,
// which checks them with its own reader: both apps accept the ok- files and refuse the bad- ones.
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileChart, parseVisual, toVisual, visualTable, vizChart, vizEncodings } from '../../src/shared/visual'

const dir = path.resolve('tests/fixtures/svisual')
const read = (n: string) => readFileSync(path.join(dir, n), 'utf8')

describe('Simple Visual files', () => {
  it('accepts every ok- sample and refuses every bad- one', () => {
    const files = readdirSync(dir).filter((f) => f.endsWith('.svisual'))
    expect(files.length).toBeGreaterThanOrEqual(12)
    for (const f of files) {
      let err: unknown = null
      try {
        parseVisual(read(f))
      } catch (e) {
        err = e
      }
      expect(err === null, `${f}: ${String(err)}`).toBe(f.startsWith('ok-'))
    }
  })
  it('says when a file is from a newer version', () => {
    expect(() => parseVisual(read('bad-version.svisual'))).toThrow(/newer version/)
  })
  it('keeps only the fields it knows', () => {
    const v = parseVisual(read('ok-viz.svisual'))
    expect(Object.keys(v)).not.toContain('futureField')
    expect(Object.keys(v.columns[4])).not.toContain('unknown')
  })
  it('types the columns for the engine: dates in days, times in milliseconds', () => {
    const t = visualTable(parseVisual(read('ok-budget.svisual')))
    expect(t.rowCount).toBe(4)
    expect(t.columns.map((c) => [c.name, c.type])).toEqual([['Month', 'DATE'], ['Category', 'VARCHAR'], ['Spending', 'DOUBLE'], ['Share', 'DOUBLE']])
    expect(t.columns[0].values[0]).toBe(Date.UTC(2026, 9, 1) / 86_400_000)
    expect(t.columns[2].values).toEqual([412.35, 187.5, 398.1, null])
    const v = visualTable(parseVisual(read('ok-viz.svisual')))
    expect(v.columns.map((c) => c.type)).toEqual(['VARCHAR', 'BOOLEAN', 'TIMESTAMP', 'DOUBLE', 'DOUBLE'])
    expect(v.columns[2].values[0]).toBe(Date.UTC(2026, 11, 1, 9, 30))
  })
  it('maps chart types both ways, and anything else to a table', () => {
    for (const t of ['bar', 'stacked-bar', 'horizontal-bar', 'line', 'area', 'pie', 'donut', 'scatter', 'heatmap', 'treemap', 'sankey', 'waterfall', 'calendar', 'kpi', 'gauge', 'table', 'crosstab']) {
      const c = vizChart(t)
      expect(fileChart(c.type, c.options), t).toBe(t)
    }
    expect(vizChart('evil-chart').type).toBe('table')
    expect(fileChart('gantt', {})).toBe('table')
  })
  it('draws a file with its dimensions on the axis and color and its measures as values', () => {
    const v = parseVisual(read('ok-budget.svisual'))
    expect(vizEncodings(v, 'bar')).toEqual({ x: [{ field: 'Month', grain: 'month' }], y: [{ field: 'Spending', agg: 'sum' }, { field: 'Share', agg: 'sum' }], color: { field: 'Category' }, detail: [], tooltip: [] })
    expect(vizEncodings(v, 'table').x.map((f) => f.field)).toEqual(['Month', 'Category', 'Spending', 'Share'])
  })
})

describe('publishing a chart', () => {
  it('writes a file both apps accept: types, grains, formats, engine values and unique names', () => {
    const v = toVisual(
      { name: 'Sales\u0007 by month', type: 'bar', options: { stack: 'stacked' } },
      [
        { name: 'Order date', kind: 'dim', type: 'DATE', grain: 'month' },
        { name: 'Region', kind: 'dim', type: 'VARCHAR' },
        { name: 'Placed', kind: 'dim', type: 'TIMESTAMP' },
        { name: 'Open', kind: 'dim', type: 'BOOLEAN' },
        { name: 'SUM(Revenue)', kind: 'measure', type: 'DOUBLE', format: '$#,##0' },
        { name: 'sum(revenue)', kind: 'measure', type: 'DOUBLE', format: '0.0%' },
        { name: 'Orders', kind: 'measure', type: 'BIGINT' }
      ],
      [
        ['2026-10-01', 'East', '2026-10-03 09:30:00.123456', true, 1250.5, 0.25, '12'],
        ['2026-11-01 00:00:00', null, 'not a time', 'x', Number.NaN, null, 3]
      ],
      '0.3.0'
    )
    expect(v.chart).toBe('stacked-bar')
    expect(v.title).toBe('Sales  by month')
    expect(v.columns.map((c) => [c.name, c.type, c.grain ?? c.format ?? ''])).toEqual([
      ['Order date', 'date', 'month'],
      ['Region', 'text', ''],
      ['Placed', 'datetime', ''],
      ['Open', 'boolean', ''],
      ['SUM(Revenue)', 'number', 'currency'],
      ['sum(revenue) (2)', 'number', 'percent'],
      ['Orders', 'number', '']
    ])
    expect(v.rows).toEqual([
      ['2026-10-01', 'East', '2026-10-03T09:30:00.123456Z', true, 1250.5, 0.25, 12],
      ['2026-11-01', null, null, null, null, null, 3]
    ])
    expect(parseVisual(JSON.stringify(v))).toEqual(v)
  })
  it('puts dimensions first, as the format draws them', () => {
    const v = toVisual({ name: 'c', type: 'bar', options: {} }, [{ name: 'Month', kind: 'dim', type: 'DATE' }, { name: 'Sales', kind: 'measure', type: 'DOUBLE' }, { name: 'Region', kind: 'dim', type: 'VARCHAR' }], [['2026-01-01', 5, 'East']], '0.3.0')
    expect(v.columns.map((c) => c.name)).toEqual(['Month', 'Region', 'Sales'])
    expect(v.rows).toEqual([['2026-01-01', 'East', 5]])
  })
})

describe('the shared sample of a published Simple Viz file', () => {
  it('is what toVisual writes (Simple Budget reads the same file in its tests)', () => {
    const { updatedAt, ...v } = toVisual(
      { name: 'Revenue by month', type: 'bar', options: { stack: 'stacked' } },
      [
        { name: 'Month', kind: 'dim', type: 'DATE', grain: 'month' },
        { name: 'Region', kind: 'dim', type: 'VARCHAR' },
        { name: 'Placed', kind: 'dim', type: 'TIMESTAMP' },
        { name: 'Placed (local)', kind: 'dim', type: 'TIMESTAMP WITH TIME ZONE' },
        { name: 'Open', kind: 'dim', type: 'BOOLEAN' },
        { name: 'Sum of Revenue', kind: 'measure', type: 'DOUBLE', format: '$#,##0.00' },
        { name: 'Share', kind: 'measure', type: 'DOUBLE', format: '0.0%' },
        { name: 'Orders', kind: 'measure', type: 'BIGINT' }
      ],
      [
        ['2026-10-01', 'East', '2026-10-03 09:30:00.123456', '2026-10-03 09:30:00+05', true, 1250.5, 0.25, '12'],
        ['2026-11-01', 'West', '2026-11-04 17:05:09', '2026-11-04 17:05:09.5-0330', false, 980, 0.125, 7],
        ['2026-11-01', null, null, null, null, null, null, 0]
      ],
      '0.3.0'
    )
    const { updatedAt: _, ...want } = JSON.parse(read('ok-viz-published.svisual'))
    expect(v).toEqual(want)
    expect(Date.parse(updatedAt!)).not.toBeNaN()
  })
})
