import { describe, it, expect } from 'vitest'
import { parsePackage } from 'simple-viz-to-budget-core/package/index'
import type { Chart } from 'simple-viz-to-budget-core/types/charts'
import type { Dashboard } from 'simple-viz-to-budget-core/types/dashboards'
import { budgetPackage, projectFromPackage } from '@/core/project/budget-package'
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
