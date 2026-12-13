import { describe, it, expect } from 'vitest'
import { parsePackage } from 'simple-viz-to-budget-core/package/index'
import type { Chart } from 'simple-viz-to-budget-core/types/charts'
import type { Dashboard } from 'simple-viz-to-budget-core/types/dashboards'
import { budgetPackage, mergePackage, projectFromPackage } from '@/core/project/budget-package'
import { newProject } from '@/core/project/sviz'
import { DEFAULT_REFRESH, type Project } from '@/shared/project'

const chart = (id: string, dataset: string, extra: Partial<Chart> = {}): Chart => ({ id, name: `Chart ${id}`, dataset, type: 'bar', enc: { x: [], y: [], detail: [], tooltip: [] }, filters: [], options: {}, updatedAt: 1, ...extra })
const dash = (id: string, charts: string[], actions: Dashboard['actions'] = []): Dashboard => ({ id, name: `Dash ${id}`, size: { mode: 'fit', w: 1200, h: 800 }, items: charts.map((c, i) => ({ id: `i${i}`, kind: 'chart', chartId: c, x: 0, y: 0, w: 100, h: 100 })), actions, updatedAt: 1 })
const relations = [
  { name: 'transactions', kind: 'live' as const, columns: [{ name: 'amount', type: 'DECIMAL(18,2)' }, { name: 'date', type: 'DATE' }] },
  { name: 'accts', kind: 'live' as const, columns: [{ name: 'name', type: 'VARCHAR' }] }
]

function project(): Project {
  const p = newProject('Budget')
  p.sources.push({ id: 'b', kind: 'simple-budget', name: 'Simple Budget (Me)', profileId: 'prof-1', profileLabel: 'Me', tables: [{ alias: 'transactions', ref: 'transactions' }, { alias: 'accts', ref: 'accounts' }], refresh: DEFAULT_REFRESH })
  p.sources.push({ id: 'f', kind: 'file', format: 'csv', name: 'sales.csv', path: '/home/u/sales.csv', tables: [{ alias: 'sales' }], refresh: DEFAULT_REFRESH })
  p.datasets.push({ id: 'd1', name: 'big_spend', sql: 'SELECT * FROM transactions WHERE amount < -100' })
  p.charts.push(chart('c1', 'big_spend', { options: { tooltipChart: 'c3' } }), chart('c2', 'accts'), chart('c3', 'transactions'), chart('c4', 'sales'))
  p.calcs.push({ id: 'k1', dataset: 'big_spend', name: 'Abs', formula: 'ABS([amount])' }, { id: 'k2', dataset: 'sales', name: 'Other', formula: '1' })
  p.dashboards.push(dash('home', ['c1'], [{ id: 'a1', kind: 'navigate', source: '*', target: 'detail' }]), dash('detail', ['c2']), dash('elsewhere', ['c4']))
  return p
}

describe('publishing to Simple Budget', () => {
  it('packages a dashboard, those it opens and what they read, and nothing else', () => {
    const { pkg, problems } = budgetPackage(project(), 'home', { appVersion: '0.4.0', relations })
    expect(problems).toEqual([])
    expect(pkg.dashboards.map((d) => d.id)).toEqual(['home', 'detail'])
    expect(pkg.charts.map((c) => c.id).sort()).toEqual(['c1', 'c2', 'c3'])
    expect(pkg.calcs.map((c) => c.name)).toEqual(['Abs'])
    // The alias becomes a view over Simple Budget's table; the dataset follows what it reads.
    expect(pkg.datasets).toEqual([
      { name: 'accts', sql: 'SELECT * FROM "accounts"' },
      { name: 'big_spend', sql: 'SELECT * FROM transactions WHERE amount < -100' }
    ])
    expect(pkg.requires.tables).toEqual([
      { name: 'transactions', columns: relations[0].columns },
      { name: 'accounts', columns: relations[1].columns }
    ])
    expect(JSON.stringify(pkg)).not.toMatch(/sales\.csv|\/home\/u/)
    // What Simple Budget reads it as.
    expect(parsePackage(JSON.stringify(pkg)).problems).toEqual([])
  })

  it('says why a dashboard reading other data can’t be published', () => {
    const { problems } = budgetPackage(project(), 'elsewhere', { appVersion: '0.4.0', relations })
    expect(problems).toEqual(['The chart “Chart c4” reads “sales”, which isn’t one of Simple Budget’s tables. A dashboard in Simple Budget can only read Simple Budget’s data.'])
    const p = project()
    p.sources[0].tables[0].types = { amount: 'DOUBLE' }
    expect(budgetPackage(p, 'home', { appVersion: '0.4.0', relations }).problems[0]).toMatch(/column types changed/)
  })

  it('updates the dashboard it was published as, and opens back as a project linked to it', () => {
    const p = project()
    p.budgetLinks = { home: { profileId: 'prof-1', dashboardId: 'pkg-12345678', revision: 4 } }
    const { pkg } = budgetPackage(p, 'home', { appVersion: '0.4.0', relations })
    expect([pkg.id, pkg.revision, pkg.baseRevision]).toEqual(['pkg-12345678', 5, 4])
    expect(budgetPackage(p, 'home', { appVersion: '0.4.0', relations, copy: true }).pkg.id).not.toBe('pkg-12345678')

    const back = projectFromPackage({ ...pkg, revision: 5 }, { profileId: 'prof-1', profileLabel: 'Me' })
    expect(back.budgetLinks).toEqual({ home: { profileId: 'prof-1', dashboardId: 'pkg-12345678', revision: 5 } })
    expect(back.sources[0].tables).toEqual([{ alias: 'transactions', ref: 'transactions' }, { alias: 'accounts', ref: 'accounts' }])
    const again = budgetPackage(back, 'home', { appVersion: '0.4.0', relations: [relations[0], { ...relations[1], name: 'accounts' }] })
    expect(again.problems).toEqual([])
    expect(again.pkg.datasets.map((d) => d.name)).toEqual(['big_spend', 'accts'])
  })
})

describe('adding from Simple Budget to the open project', () => {
  const me = { profileId: 'prof-1', profileLabel: 'Me' }
  /** A package as Simple Budget converts one of its own dashboards: two charts, a note, a calculated field. */
  const native = () => {
    const p = newProject('x')
    p.charts.push(chart('c-t1', 'transactions', { name: 'Spending', enc: { x: [{ field: 'date' }], y: [{ field: 'Rate', agg: 'none' }], detail: [], tooltip: [] }, filters: [{ id: 'accounts', field: 'account', op: 'in', values: ['Checking'] }] }), chart('c-t2', 'accounts'))
    p.calcs.push({ id: 'budget-r', dataset: 'transactions', name: 'Rate', formula: 'SUM([amount]) * 2' })
    p.dashboards.push({ ...dash('main', ['c-t1', 'c-t2'], [{ id: 'cross-filter', kind: 'filter', source: '*', target: '*' }]), name: 'Overview', devices: { phone: { w: 400, h: 800, pos: { i0: { x: 0, y: 0, w: 400, h: 200 } } } } })
    p.dashboards[0].items.push({ id: 't3', kind: 'text', text: 'Note', x: 0, y: 0, w: 100, h: 50 })
    p.sources.push({ id: 'b', kind: 'simple-budget', name: 'x', profileId: 'prof-1', profileLabel: 'Me', tables: [{ alias: 'transactions', ref: 'transactions' }, { alias: 'accounts', ref: 'accounts' }], refresh: DEFAULT_REFRESH })
    const { pkg } = budgetPackage(p, 'main', { appVersion: '0.4.0', relations: [relations[0], { ...relations[1], name: 'accounts' }] })
    return pkg
  }

  it('adds a dashboard as a new page, under new ids, reading the project’s aliases', () => {
    const p = project()
    p.calcs.push({ id: 'k3', dataset: 'transactions', name: 'Rate', formula: 'SUM([amount])' })
    const before = JSON.stringify(p)
    const r = mergePackage(p, native(), me)
    expect(JSON.stringify(p)).toBe(before)
    const q = r.project
    expect(q.dashboards.slice(0, 3)).toEqual(p.dashboards)
    const page = q.dashboards.find((d) => d.id === r.page)!
    expect(page.name).toBe('Overview')
    // The project reads Simple Budget's accounts as accts: the charts follow.
    const added = q.charts.slice(p.charts.length)
    expect(added.map((c) => c.dataset)).toEqual(['transactions', 'accts'])
    expect(q.sources.find((s) => s.kind === 'simple-budget')!.tables).toEqual(p.sources[0].tables)
    expect(q.datasets).toEqual(p.datasets)
    // Every reference follows the new ids; '*' stays.
    expect(page.items.filter((i) => i.kind === 'chart').map((i) => i.chartId)).toEqual(added.map((c) => c.id))
    expect(added.every((c) => !p.charts.some((x) => x.id === c.id))).toBe(true)
    expect(page.actions).toMatchObject([{ kind: 'filter', source: '*', target: '*' }])
    expect(Object.keys(page.devices!.phone!.pos)).toEqual([page.items[0].id])
    // A calculated field of the same name but another formula is renamed, and so is its use.
    const rate = q.calcs.find((c) => c.name === 'Rate (Simple Budget)')!
    expect([rate.dataset, rate.formula]).toEqual(['transactions', 'SUM([amount]) * 2'])
    expect(added[0].enc.y).toEqual([{ field: 'Rate (Simple Budget)', agg: 'none' }])
    expect(added[0].filters).toEqual([{ id: 'accounts', field: 'account', op: 'in', values: ['Checking'] }])
    expect(r.report).toEqual(['This project already has a calculated field “Rate”; the one from Simple Budget is “Rate (Simple Budget)”.'])
  })

  it('places a chart on the dashboard shown, in free space, as a new copy each time', () => {
    const one = native()
    one.dashboards[0].items = one.dashboards[0].items.filter((i) => i.chartId === 'c-t1')
    const p = project()
    const a = mergePackage(p, one, me, 'home')
    const b = mergePackage(a.project, one, me, 'home')
    expect([a.page, b.page]).toEqual(['home', 'home'])
    const home = b.project.dashboards.find((d) => d.id === 'home')!
    expect(b.project.dashboards.length).toBe(p.dashboards.length)
    expect(home.actions).toEqual(p.dashboards[0].actions)
    const [first, second] = home.items.slice(1)
    expect(new Set([first.id, second.id, first.chartId, second.chartId]).size).toBe(4)
    expect(b.project.charts.slice(-2).map((c) => c.name)).toEqual(['Spending', 'Spending 2'])
    // Not on top of what's there.
    const overlap = (x: typeof first, y: typeof first) => x.x < y.x + y.w && y.x < x.x + x.w && x.y < y.y + y.h && y.y < x.y + x.h
    expect(overlap(first, home.items[0]) || overlap(second, home.items[0]) || overlap(first, second)).toBe(false)
    // The same calculated field is reused, not added again.
    expect(b.project.calcs.filter((c) => c.name.startsWith('Rate')).length).toBe(1)
  })

  it('puts a chart below everything when the dashboard is full, and the dashboard grows', () => {
    const one = native()
    one.dashboards[0].items = [{ ...one.dashboards[0].items[0], w: 600, h: 380 }]
    const p = project()
    p.dashboards[0] = { ...p.dashboards[0], size: { mode: 'fixed', w: 640, h: 420 }, items: [{ id: 'i0', kind: 'chart', chartId: 'c1', x: 0, y: 0, w: 640, h: 420 }] }
    const home = mergePackage(p, one, me, 'home').project.dashboards[0]
    const added = home.items[1]
    expect([added.x, added.w, added.h]).toEqual([16, 600, 384])
    expect(added.y).toBeGreaterThanOrEqual(420)
    expect(home.size.h).toBeGreaterThanOrEqual(added.y + added.h)
    // A tiled one is tiled again: nothing overlaps.
    const tiled = mergePackage({ ...p, dashboards: [{ ...p.dashboards[0], tiled: true }, ...p.dashboards.slice(1)] }, one, me, 'home').project.dashboards[0]
    const [a, b] = tiled.items
    expect(a.y + a.h <= b.y || b.y + b.h <= a.y || a.x + a.w <= b.x || b.x + b.w <= a.x).toBe(true)
  })

  it('adds the tables to a project that doesn’t read them, under free names', () => {
    const p = newProject('Mine')
    p.sources.push({ id: 'f', kind: 'file', format: 'csv', name: 't.csv', path: '/home/u/t.csv', tables: [{ alias: 'transactions' }], refresh: DEFAULT_REFRESH })
    const { project: q, page } = mergePackage(p, native(), me)
    const src = q.sources.find((s) => s.kind === 'simple-budget')!
    expect(src.tables).toEqual([{ alias: 'transactions_2', ref: 'transactions' }, { alias: 'accounts', ref: 'accounts' }])
    expect(q.charts.map((c) => c.dataset)).toEqual(['transactions_2', 'accounts'])
    expect(q.calcs.map((c) => c.dataset)).toEqual(['transactions_2'])
    expect(page).toBe(q.dashboards[0].id)
    expect(() => mergePackage(q, native(), { profileId: 'other', profileLabel: 'Other' })).toThrow('another Simple Budget profile')
  })
})
