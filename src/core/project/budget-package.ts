// Publishing to Simple Budget: a dashboard (and those it navigates to) as a dashboard package
// (simple-viz-to-budget-core/package), and back. A package holds the definition only: charts, calculated fields,
// parameters, datasets' SQL and the Simple Budget tables they read, never rows, sources' paths or credentials.
//
// Simple Budget loads each table it offers under its own name (transactions, accounts…). Here the project reads them
// through aliases; an alias that differs becomes a package dataset over the table, so nothing else is rewritten.

import { compat, ENGINE_VERSION, PACKAGE_FORMAT, PACKAGE_SCHEMA, type DashboardPackage } from 'simple-viz-to-budget-core/package/index'
import { tableSource, type Model } from 'simple-viz-to-budget-core/types/model'
import type { Chart } from 'simple-viz-to-budget-core/types/charts'
import type { Dashboard } from 'simple-viz-to-budget-core/types/dashboards'
import type { RelationInfo } from 'simple-viz-to-budget-core/types/engine'
import { isBudgetSource, PROJECT_SCHEMA_VERSION, type BudgetLink, type Dataset, type Project } from '../../shared/project'
import { newId } from './sviz'

const q = (name: string) => `"${name.replace(/"/g, '""')}"`

/** Whether `sql` names `name` as an identifier (bare or quoted). Errs towards yes: an extra dataset costs nothing. */
const mentions = (sql: string, name: string) => new RegExp(`(^|[^A-Za-z0-9_$])"?${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"?(?![A-Za-z0-9_$])`, 'i').test(sql)

/** The dashboard and those its actions and buttons open, in project order. */
export function reachable(p: Project, start: string): Dashboard[] {
  const seen = new Set<string>()
  const walk = (id: string) => {
    const d = p.dashboards.find((x) => x.id === id)
    if (!d || seen.has(id)) return
    seen.add(id)
    for (const a of d.actions) if (a.kind === 'navigate') walk(a.target)
    for (const it of d.items) if (it.button?.action === 'navigate' && it.button.target) walk(it.button.target)
  }
  walk(start)
  return p.dashboards.filter((d) => seen.has(d.id))
}

export interface PublishOptions {
  appVersion: string
  /** The project's relations with their columns (the engine's). */
  relations: RelationInfo[]
  /** Set as Simple Budget's home page. */
  home?: boolean
  /** Publish as a new dashboard even if this one was published before. */
  copy?: boolean
}

/**
 * The package for dashboard `dashId`, and what stops it being published (empty: nothing). Its id and base revision
 * come from the project's link to Simple Budget, unless it's a copy.
 */
export function budgetPackage(p: Project, dashId: string, o: PublishOptions): { pkg: DashboardPackage; problems: string[] } {
  const problems: string[] = []
  const dashboards = reachable(p, dashId)
  const start = dashboards.find((d) => d.id === dashId)
  if (!start) throw new Error('That dashboard isn’t in this project.')
  const budget = p.sources.find(isBudgetSource)
  if (!budget) problems.push('This project doesn’t read Simple Budget. Connect Simple Budget and build the dashboard from its tables.')

  // Charts on the dashboards, and those shown in their tooltips.
  const charts: Chart[] = []
  const addChart = (id: string | undefined) => {
    const c = id ? p.charts.find((x) => x.id === id) : undefined
    if (!c || charts.includes(c)) return
    charts.push(c)
    addChart(c.options.tooltipChart)
  }
  for (const d of dashboards) for (const it of d.items) addChart(it.chartId)

  // What they read: models, then datasets and Simple Budget's tables, each dataset after those it reads.
  const tables = new Map((budget?.tables ?? []).map((t) => [t.alias.toLowerCase(), t]))
  const datasets = new Map(p.datasets.map((d) => [d.name.toLowerCase(), d]))
  const relationNames = [...tables.values()].map((t) => t.alias).concat(p.datasets.map((d) => d.name))
  const models: Model[] = []
  const usedTables = new Map<string, { alias: string; ref: string }>()
  const usedDatasets: Dataset[] = []
  const seen = new Set<string>()
  const visit = (name: string, by: string) => {
    const k = name.toLowerCase()
    if (seen.has(k)) return
    seen.add(k)
    const m = p.models.find((x) => x.name.toLowerCase() === k)
    if (m) {
      models.push(m)
      for (const t of m.tables) visit(tableSource(t), by)
      return
    }
    const t = tables.get(k)
    if (t) {
      if (t.types && Object.keys(t.types).length) problems.push(`Simple Budget’s table “${t.alias}” has column types changed in this project. Simple Budget shows its tables as they are: undo those changes to publish.`)
      usedTables.set(k, { alias: t.alias, ref: t.ref ?? t.alias })
      return
    }
    const d = datasets.get(k)
    if (d) {
      for (const other of relationNames) if (other.toLowerCase() !== k && mentions(d.sql, other)) visit(other, `the dataset “${d.name}”`)
      usedDatasets.push(d)
      return
    }
    problems.push(`${by} reads “${name}”, which isn’t one of Simple Budget’s tables. A dashboard in Simple Budget can only read Simple Budget’s data.`)
  }
  for (const c of charts) visit(c.dataset, `The chart “${c.name}”`)

  const refs = new Set([...usedTables.values()].map((t) => t.ref.toLowerCase()))
  const aliasViews = [...usedTables.values()].filter((t) => t.alias.toLowerCase() !== t.ref.toLowerCase())
  for (const t of aliasViews) if (refs.has(t.alias.toLowerCase())) problems.push(`The name “${t.alias}” is used for two of Simple Budget’s tables. Rename it in Data to publish.`)
  for (const d of usedDatasets) if (refs.has(d.name.toLowerCase())) problems.push(`The dataset “${d.name}” has the name of a Simple Budget table. Rename it to publish.`)

  const columns = (alias: string) => (o.relations.find((r) => r.name.toLowerCase() === alias.toLowerCase())?.columns ?? []).map((c) => ({ name: c.name, type: c.type }))
  const used = new Set(seen)
  const mapIds = new Set(charts.map((c) => c.options.map).filter(Boolean))
  const link = o.copy ? undefined : p.budgetLinks?.[dashId]
  const now = Date.now()
  const pkg: DashboardPackage = {
    format: PACKAGE_FORMAT,
    schemaVersion: PACKAGE_SCHEMA,
    id: link?.dashboardId ?? crypto.randomUUID(),
    revision: link ? link.revision + 1 : 1,
    ...(link ? { baseRevision: link.revision } : {}),
    name: start.name,
    createdAt: now,
    updatedAt: now,
    app: { name: 'Simple Viz', version: o.appVersion },
    engine: { version: ENGINE_VERSION, requires: ENGINE_VERSION },
    home: start.id,
    dashboards,
    charts,
    calcs: p.calcs.filter((c) => used.has(c.dataset.toLowerCase())),
    params: p.params,
    hierarchies: p.hierarchies.filter((h) => used.has(h.dataset.toLowerCase())),
    datasets: [...aliasViews.map((t) => ({ name: t.alias, sql: `SELECT * FROM ${q(t.ref)}` })), ...usedDatasets.map((d) => ({ name: d.name, sql: d.sql, ...(d.description ? { description: d.description } : {}) }))],
    models,
    maps: (p.maps ?? []).filter((m) => mapIds.has(m.id)),
    requires: { source: 'simple-budget', tables: [...usedTables.values()].map((t) => ({ name: t.ref, columns: columns(t.alias) })) },
    placement: { home: !!o.home }
  }
  problems.push(...compat(pkg))
  return { pkg, problems: [...new Set(problems)] }
}

/**
 * A package from Simple Budget as a project reading that profile: its tables under their own names, its datasets,
 * charts and dashboards. Its home dashboard is linked back, so publishing it again updates the same one.
 */
export function projectFromPackage(pkg: DashboardPackage, budget: { profileId: string; profileLabel: string }): Project {
  const link: BudgetLink = { profileId: budget.profileId, dashboardId: pkg.id, revision: pkg.revision }
  return {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    id: newId(),
    title: pkg.name,
    createdAt: Date.now(),
    sources: [
      {
        id: newId(),
        kind: 'simple-budget',
        name: `Simple Budget (${budget.profileLabel})`,
        profileId: budget.profileId,
        profileLabel: budget.profileLabel,
        tables: pkg.requires.tables.map((t) => ({ alias: t.name, ref: t.name })),
        refresh: { onOpen: true, watch: false, onFocus: false, everyMin: 0 }
      }
    ],
    datasets: pkg.datasets.map((d) => ({ id: newId(), name: d.name, sql: d.sql, ...(d.description ? { description: d.description } : {}) })),
    queries: [],
    charts: pkg.charts,
    models: pkg.models,
    hierarchies: pkg.hierarchies,
    calcs: pkg.calcs,
    params: pkg.params,
    dashboards: pkg.dashboards,
    maps: pkg.maps,
    stories: [],
    budgetLinks: { [pkg.home]: link }
  }
}
