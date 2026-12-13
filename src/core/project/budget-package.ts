// Publishing to Simple Budget: a dashboard (and those it navigates to) as a dashboard package
// (simple-viz-to-budget-core/package), and back. A package holds the definition only: charts, calculated fields,
// parameters, datasets' SQL and the Simple Budget tables they read, never rows, sources' paths or credentials.
//
// Simple Budget loads each table it offers under its own name (transactions, accounts…). Here the project reads them
// through aliases; an alias that differs becomes a package dataset over the table, so nothing else is rewritten.

import { compat, ENGINE_VERSION, PACKAGE_FORMAT, PACKAGE_SCHEMA, type DashboardPackage } from 'simple-viz-to-budget-core/package/index'
import { tableSource, type Model } from 'simple-viz-to-budget-core/types/model'
import type { CalcField, Chart } from 'simple-viz-to-budget-core/types/charts'
import type { DashItem, Dashboard } from 'simple-viz-to-budget-core/types/dashboards'
import { findSlot, snap, tileItems } from 'simple-viz-to-budget-core/dashboard'
import type { RelationInfo } from 'simple-viz-to-budget-core/types/engine'
import { isBudgetSource, PROJECT_SCHEMA_VERSION, relationNames, uniqueAlias, type BudgetLink, type BudgetSource, type Dataset, type Project } from '../../shared/project'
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

/** `base`, or `base 2`, `base 3`… : the first not in `taken` (lower case), which then holds it. */
function uniqueName(base: string, taken: Set<string>): string {
  let n = base
  for (let i = 2; taken.has(n.toLowerCase()); i++) n = `${base} ${i}`
  taken.add(n.toLowerCase())
  return n
}

/** Renames `field` references (any depth: encodings, filters, sorts, hierarchy levels, sets) per `names` (lower case → new). */
function renameFields<T>(x: T, names: Map<string, string> | undefined): T {
  if (!names?.size) return x
  const walk = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(walk) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, w]) => [k, k === 'field' && typeof w === 'string' ? (names.get(w.toLowerCase()) ?? w) : walk(w)])) : v
  return walk(x) as T
}

/**
 * Adds a package from Simple Budget to a project already open: what it reads joins the project's Simple Budget source
 * (created if there's none), and everything gets new ids, so adding the same thing twice makes two independent copies.
 * Without `onto` its dashboards become new pages (`page`: the first one shown); with `onto` (a dashboard of the
 * project) its charts are placed on that dashboard, in free space. `report`: what may need a look. Nothing is linked
 * back to Simple Budget: it's a copy.
 */
export function mergePackage(p: Project, pkg: DashboardPackage, budget: { profileId: string; profileLabel: string }, onto?: string): { project: Project; page?: string; report: string[] } {
  const report: string[] = []
  const taken = relationNames(p)
  /** Relation names in the package (lower case) → the project's. */
  const rel = new Map<string, string>()
  const to = (name: string) => rel.get(name.toLowerCase()) ?? name

  // Simple Budget's tables, under the alias the project reads them by (a new one if it doesn't yet).
  const existing = p.sources.find(isBudgetSource)
  if (existing && existing.profileId !== budget.profileId) throw new Error(`This project reads another Simple Budget profile (${existing.profileLabel}).`)
  const tables = [...(existing?.tables ?? [])]
  for (const t of pkg.requires.tables) {
    let alias = tables.find((x) => (x.ref ?? x.alias) === t.name)?.alias
    if (!alias) {
      alias = uniqueAlias(t.name, taken)
      taken.add(alias.toLowerCase())
      tables.push({ alias, ref: t.name })
    }
    rel.set(t.name.toLowerCase(), alias)
  }
  const source: BudgetSource = existing
    ? { ...existing, tables }
    : { id: newId(), kind: 'simple-budget', name: `Simple Budget (${budget.profileLabel})`, profileId: budget.profileId, profileLabel: budget.profileLabel, tables, refresh: { onOpen: true, watch: false, onFocus: false, everyMin: 0 } }

  // Datasets: a view that only renames one of Simple Budget's tables reads the project's alias; the same SQL under
  // the same name is reused; a name the project already uses is changed.
  const datasets: Dataset[] = []
  for (const d of pkg.datasets) {
    const view = /^SELECT \* FROM "((?:[^"]|"")+)"$/.exec(d.sql.trim())?.[1].replace(/""/g, '"')
    if (view && rel.has(view.toLowerCase()) && pkg.requires.tables.some((t) => t.name === view)) {
      rel.set(d.name.toLowerCase(), to(view))
      continue
    }
    const same = p.datasets.find((x) => x.name.toLowerCase() === d.name.toLowerCase() && x.sql.trim() === d.sql.trim())
    if (same) {
      rel.set(d.name.toLowerCase(), same.name)
      continue
    }
    const name = taken.has(d.name.toLowerCase()) ? uniqueAlias(d.name, taken) : d.name
    taken.add(name.toLowerCase())
    rel.set(d.name.toLowerCase(), name)
    datasets.push({ id: newId(), name, sql: d.sql, ...(d.description ? { description: d.description } : {}) })
  }
  for (const d of datasets)
    for (const [from, name] of rel) if (from !== name.toLowerCase() && mentions(d.sql, from)) report.push(`The dataset “${d.name}” reads “${from}”, which this project calls “${name}”. Change its SQL to match.`)

  // Models: one the project has by that name is used as it is.
  const models = pkg.models
    .filter((m) => !p.models.some((x) => x.name.toLowerCase() === m.name.toLowerCase()))
    .map((m) => ({ ...m, id: newId(), tables: m.tables.map((t) => (to(tableSource(t)) === tableSource(t) ? t : { ...t, source: to(tableSource(t)) })) }))

  // Calculated fields: the same one is reused; another with the same name is renamed, and so are its uses.
  const fieldNames = new Map<string, Map<string, string>>()
  const calcs: CalcField[] = []
  for (const c of pkg.calcs) {
    const dataset = to(c.dataset)
    const mine = p.calcs.find((x) => x.dataset.toLowerCase() === dataset.toLowerCase() && x.name.toLowerCase() === c.name.toLowerCase())
    if (mine && mine.formula === c.formula) continue
    let name = c.name
    if (mine) {
      const names = new Set(p.calcs.filter((x) => x.dataset.toLowerCase() === dataset.toLowerCase()).map((x) => x.name.toLowerCase()))
      name = uniqueName(`${c.name} (Simple Budget)`, names)
      const m = fieldNames.get(dataset.toLowerCase()) ?? new Map<string, string>()
      fieldNames.set(dataset.toLowerCase(), m.set(c.name.toLowerCase(), name))
      report.push(`This project already has a calculated field “${c.name}”; the one from Simple Budget is “${name}”.`)
    }
    calcs.push({ ...c, id: newId(), dataset, name })
  }
  const renamed = (dataset: string) => fieldNames.get(dataset.toLowerCase())
  for (const c of calcs) {
    for (const [from, name] of renamed(c.dataset) ?? []) c.formula = c.formula.replace(new RegExp(`\\[${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]`, 'gi'), `[${name}]`)
    if (c.set) c.set = renameFields(c.set, renamed(c.dataset))
  }

  // Charts and dashboards, under new ids and names the project doesn't use yet.
  const chartIds = new Map(pkg.charts.map((c) => [c.id, newId()]))
  const chartNames = new Set(p.charts.map((c) => c.name.toLowerCase()))
  const charts: Chart[] = pkg.charts.map((c) => {
    const dataset = to(c.dataset)
    const tip = c.options.tooltipChart
    return {
      ...renameFields({ enc: c.enc, filters: c.filters, options: c.options }, renamed(dataset)),
      ...(tip ? { options: { ...renameFields(c.options, renamed(dataset)), tooltipChart: chartIds.get(tip) ?? tip } } : {}),
      id: chartIds.get(c.id)!,
      name: uniqueName(c.name, chartNames),
      dataset,
      type: c.type,
      ...(c.favorite ? { favorite: true } : {}),
      updatedAt: Date.now()
    } as Chart
  })
  const hierarchies = pkg.hierarchies
    .map((h) => ({ ...renameFields(h, renamed(to(h.dataset))), id: newId(), dataset: to(h.dataset) }))
    .filter((h) => !p.hierarchies.some((x) => x.dataset.toLowerCase() === h.dataset.toLowerCase() && x.name.toLowerCase() === h.name.toLowerCase()))
  const params = pkg.params.filter((x) => !p.params.some((y) => y.name.toLowerCase() === x.name.toLowerCase()))
  const maps = pkg.maps.filter((x) => !(p.maps ?? []).some((y) => y.id === x.id))

  const dashIds = new Map(pkg.dashboards.map((d) => [d.id, newId()]))
  const itemIds = new Map(pkg.dashboards.flatMap((d) => d.items.flatMap((i) => [[i.id, newId()] as const, ...(i.group ? [[i.group, newId()] as const] : [])])))
  const item = (id: string) => (id === '*' ? id : (itemIds.get(id) ?? id))
  const items = (d: Dashboard): DashItem[] =>
    d.items.map((i) => ({
      ...i,
      id: item(i.id),
      ...(i.group ? { group: item(i.group) } : {}),
      ...(i.parent ? { parent: item(i.parent) } : {}),
      ...(i.chartId ? { chartId: chartIds.get(i.chartId) ?? i.chartId } : {}),
      ...(i.button?.action === 'navigate' && i.button.target ? { button: { ...i.button, target: dashIds.get(i.button.target) ?? i.button.target } } : {})
    }))

  const target = onto ? p.dashboards.find((d) => d.id === onto) : undefined
  let dashboards = p.dashboards
  let page: string | undefined
  if (target) {
    // The charts only, each in free space at its size, as the palette adds one. With no room left, below everything,
    // the dashboard growing to fit (findSlot would shrink it, then put it over the top left). A tiled dashboard: a new
    // row at the bottom, then tiled again, as every change to one is.
    const home = pkg.dashboards.find((d) => d.id === pkg.home) ?? pkg.dashboards[0]
    let placed = [...target.items]
    let size = target.size
    const covers = (r: { x: number; y: number; w: number; h: number }) => placed.some((o) => !o.parent && r.x < o.x + o.w && o.x < r.x + r.w && r.y < o.y + o.h && o.y < r.y + r.h)
    for (const i of home ? items(home).filter((x) => x.kind === 'chart' && !x.parent) : []) {
      const { group: _, ...rest } = i
      const w = snap(Math.min(i.w, size.w - 32))
      const h = snap(i.h)
      let at = target.tiled ? { x: 0, y: size.h, w, h } : findSlot(placed, w, h, size.w, size.h)
      if (!target.tiled && (at.w < w || at.h < h || covers(at))) {
        at = { x: 16, y: snap(Math.max(0, ...placed.filter((o) => !o.parent).map((o) => o.y + o.h)) + 16), w, h }
        size = { ...size, h: Math.max(size.h, at.y + h + 16) }
      }
      placed.push({ ...rest, ...at })
    }
    if (target.tiled) placed = tileItems(placed, size.w, size.h)
    dashboards = p.dashboards.map((d) => (d === target ? { ...d, size, items: placed, updatedAt: Date.now() } : d))
    page = target.id
    // Only the charts placed, and those shown in their tooltips.
    const keep = new Set<string>()
    const use = (id: string | undefined) => {
      const c = id ? charts.find((x) => x.id === id) : undefined
      if (!c || keep.has(c.id)) return
      keep.add(c.id)
      use(c.options.tooltipChart)
    }
    for (const i of placed) if (!target.items.some((x) => x.id === i.id)) use(i.chartId)
    charts.splice(0, charts.length, ...charts.filter((c) => keep.has(c.id)))
  } else {
    const names = new Set(p.dashboards.map((d) => d.name.toLowerCase()))
    const added = pkg.dashboards.map((d) => ({
      ...d,
      id: dashIds.get(d.id)!,
      name: uniqueName(d.name, names),
      items: items(d),
      actions: d.actions.map((a) => ({
        ...a,
        id: newId(),
        source: item(a.source),
        target: a.kind === 'navigate' ? (dashIds.get(a.target) ?? a.target) : a.kind === 'filter' || a.kind === 'highlight' ? a.target.split(',').map((x) => item(x.trim())).join(',') : a.target
      })),
      ...(d.devices ? { devices: Object.fromEntries(Object.entries(d.devices).map(([k, l]) => [k, l && { ...l, pos: Object.fromEntries(Object.entries(l.pos).map(([id, v]) => [item(id), v])) }])) } : {}),
      updatedAt: Date.now()
    }))
    dashboards = [...p.dashboards, ...added]
    page = dashIds.get(pkg.home) ?? added[0]?.id
  }

  return {
    project: {
      ...p,
      sources: existing ? p.sources.map((s) => (s === existing ? source : s)) : [...p.sources, source],
      datasets: [...p.datasets, ...datasets],
      models: [...p.models, ...models],
      calcs: [...p.calcs, ...calcs],
      charts: [...p.charts, ...charts],
      hierarchies: [...p.hierarchies, ...hierarchies],
      params: [...p.params, ...params],
      maps: [...(p.maps ?? []), ...maps],
      dashboards
    },
    page,
    report: [...new Set(report)]
  }
}
