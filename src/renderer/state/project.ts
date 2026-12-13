// The open project's lifecycle: new, open, save, close, autosave, crash recovery, undo/redo, and keeping the engine
// configured with its sources and datasets. Every change to the project goes through edit().

import { get, set, toast } from './store'
import { describe, holdRequestsUntil, onEngineConnected } from './engine'
import { newProject as blankProject, newId, packProject, unpackProject } from '@/core/project/sviz'
import { DEFAULT_REFRESH, FILE_FORMATS, PROJECT_EXTENSION, isBudgetSource, isRemotePath, isSheetFormat, relationNames, toAlias, uniqueAlias, type BudgetSource, type Dataset, type FileSource, type Model, type Project, type Source } from '@/shared/project'
import { modelProblems } from 'simple-viz-to-budget-core/query/model'
import { coerceParam } from 'simple-viz-to-budget-core/types/charts'
import { setFormula } from 'simple-viz-to-budget-core/calc/compile'
import type { BudgetFilters, OpenedFile, RecoveryEntry } from '@/shared/ipc-types'
import { parsePackage } from 'simple-viz-to-budget-core/package/index'
import { setDash, useDash } from 'simple-viz-to-budget-core/react/store'
import { budgetPackage, mergePackage, projectFromPackage } from '@/core/project/budget-package'
import type { SourceStatus } from '@/shared/engine-protocol'

const api = () => window.simpleViz

// ---------------------------------------------------------------- undo history

const past: Project[] = []
const future: Project[] = []
const MAX_UNDO = 200

export const canUndo = () => past.length > 0
export const canRedo = () => future.length > 0

/** Applies a change to the project. `engine`: the change affects sources or datasets, so the engine is reconfigured. */
export function edit(fn: (p: Project) => Project, opts: { engine?: boolean; undoable?: boolean } = {}) {
  const p = get().project
  if (!p) return
  const next = fn(p)
  if (next === p) return
  if (opts.undoable !== false) {
    past.push(p)
    if (past.length > MAX_UNDO) past.shift()
    future.length = 0
  }
  set({ project: next, dirty: true, status: 'unsaved' })
  scheduleBackground()
  if (opts.engine || engineInputsChanged(p, next)) void configureEngine()
}

function engineInputsChanged(a: Project, b: Project) {
  return a.sources !== b.sources || a.datasets !== b.datasets
}

export function undo() {
  const p = get().project
  const prev = past.pop()
  if (!p || !prev) return
  future.push(p)
  set({ project: prev, dirty: true, status: 'unsaved' })
  scheduleBackground()
  if (engineInputsChanged(p, prev)) void configureEngine()
}

export function redo() {
  const p = get().project
  const next = future.pop()
  if (!p || !next) return
  past.push(p)
  set({ project: next, dirty: true, status: 'unsaved' })
  scheduleBackground()
  if (engineInputsChanged(p, next)) void configureEngine()
}

// ---------------------------------------------------------------- engine

let configuring: Promise<void> | null = null
let requested = 0
let applied = 0
const waiters: { n: number; resolve: () => void }[] = []

/**
 * Boots the engine with the project's sources and datasets (main asks before reading sources it doesn't know).
 * Changes made while a configuration is being applied are applied right after it. Queries sent meanwhile wait until
 * the configuration that includes the latest change is in place, so a dataset is queryable as soon as it is saved.
 */
export async function configureEngine(): Promise<void> {
  const n = ++requested
  holdRequestsUntil(new Promise<void>((resolve) => waiters.push({ n, resolve })))
  if (configuring) return configuring
  configuring = (async () => {
    while (applied < requested) {
      const target = requested
      const p = get().project
      try {
        if (p) {
          const { problems } = await api().engineConfigure({ id: p.id, sources: p.sources, datasets: p.datasets })
          set({ engineProblems: problems })
          problems.forEach((m) => toast(m, 'error'))
        }
      } catch (e) {
        toast(`The data engine couldn’t start: ${(e as Error).message}`, 'error')
      }
      applied = target
      for (let i = waiters.length - 1; i >= 0; i--) if (waiters[i].n <= applied) waiters.splice(i, 1)[0].resolve()
      await refreshDescribe()
    }
  })()
  try {
    await configuring
  } finally {
    configuring = null
  }
  void api().watchFiles(watchedPaths())
}

/** Reloads the relation list (names, columns, dataset errors) from the engine. */
export async function refreshDescribe() {
  if (!get().project) return
  try {
    const d = await describe()
    set({ relations: d.relations, datasetErrors: d.datasetErrors, deps: d.deps, sources: Object.fromEntries(d.statuses.map((s) => [s.id, s])) })
  } catch {
    /* engine restarting: the next status event describes again */
  }
}

let describeTimer: ReturnType<typeof setTimeout> | undefined
/** New data arrived since the last describe: charts re-query once it is described. */
let pendingChange = false
export function onEngineStatus(list: SourceStatus[]) {
  const before = get().sources
  const changed = list.some((s) => s.state === 'ok' && s.changed && before[s.id]?.state !== 'ok')
  set({ sources: { ...before, ...Object.fromEntries(list.map((s) => [s.id, s])) } })
  // Describe again after every status event, not only on a transition seen here: status events and query replies
  // travel on different channels, so a describe reply can land after the event it predates.
  pendingChange ||= changed
  clearTimeout(describeTimer)
  describeTimer = setTimeout(async () => {
    await refreshDescribe()
    if (pendingChange) set((s) => ({ dataVersion: s.dataVersion + 1 }))
    pendingChange = false
  }, 50)
}

onEngineConnected(() => void refreshDescribe())

/** Asks for a database password again (refused login, or no keychain to remember it), then reconnects. */
export async function enterPassword(sourceId: string) {
  const src = get().project?.sources.find((s) => s.id === sourceId)
  if (!src) return
  const { askText } = await import('../app/Dialogs')
  const pw = await askText(`Password for ${src.name}`, src.kind === 'file' ? 'Workbook password' : `Password for ${'user' in src && src.user ? src.user : 'the database user'}`, '', true)
  if (pw === null) return
  await api().credentialSet(sourceId, pw)
  await configureEngine()
  await refreshSources([sourceId], true)
}

export async function refreshSources(ids?: string[], force = false) {
  if (!get().project) return
  try {
    await api().engineRefresh(ids, force)
  } catch (e) {
    toast((e as Error).message, 'error')
  }
}

const watchedPaths = () => (get().project?.sources ?? []).filter((s) => s.path && !isRemotePath(s.path) && s.refresh.watch).map((s) => s.path!)

export function onFileChanged(file: string) {
  const ids = (get().project?.sources ?? []).filter((s) => s.path === file && s.refresh.watch).map((s) => s.id)
  if (ids.length) void refreshSources(ids)
}

let lastFocusRefresh = 0
export function onWindowFocus() {
  if (Date.now() - lastFocusRefresh < 10_000) return
  lastFocusRefresh = Date.now()
  const ids = (get().project?.sources ?? []).filter((s) => s.refresh.onFocus).map((s) => s.id)
  if (ids.length) void refreshSources(ids)
}

let periodic: ReturnType<typeof setInterval> | undefined
function schedulePeriodic() {
  clearInterval(periodic)
  periodic = setInterval(() => {
    const now = Date.now()
    const due = (get().project?.sources ?? []).filter((s) => s.refresh.everyMin > 0 && now - (get().sources[s.id]?.refreshedAt ?? 0) >= s.refresh.everyMin * 60_000)
    if (due.length) void refreshSources(due.map((s) => s.id))
  }, 30_000)
}

// ---------------------------------------------------------------- lifecycle

function load(project: Project, path: string | null, dirty = false) {
  past.length = 0
  future.length = 0
  set({ project, path, dirty, status: dirty ? 'unsaved' : 'saved', workspace: project.sources.length ? 'data' : 'data', relations: [], sources: {}, datasetErrors: {}, engineProblems: [] })
  schedulePeriodic()
  void configureEngine()
}

/** Runs `then` once the current project is saved or discarded (asks when there are unsaved changes). */
function whenClosed(then: 'close' | 'quit' | 'new' | { open: string } | { budget: string }): boolean {
  if (get().project && get().dirty) {
    set({ dialog: { kind: 'confirm-close', then } })
    return false
  }
  return true
}

export function newProject() {
  if (!whenClosed('new')) return
  load(blankProject(), null)
}

export async function openFiles(files: OpenedFile[]) {
  const pkg = files.find((f) => f.name.toLowerCase().endsWith('.simpleviz'))
  if (pkg) return openPackage(pkg)
  const projects = files.filter((f) => f.name.toLowerCase().endsWith(`.${PROJECT_EXTENSION}`))
  const data = files.filter((f) => !projects.includes(f))
  if (projects[0]) await openProject(projects[0])
  if (data.length) {
    if (!get().project) load(blankProject(titleFrom(data[0].name)), null, true)
    await addFiles(data.map((f) => f.path))
  }
}

const titleFrom = (name: string) => name.replace(/\.[^.]+$/, '')

async function openProject(file: OpenedFile) {
  if (!whenClosed({ open: file.path })) return
  try {
    const { project, files } = unpackProject(file.data)
    // A portable package: its data is kept for the engine before the project loads (tables without a cached copy
    // start from it; the sources are still read when they can be).
    const packaged = Object.fromEntries(Object.entries(files).filter(([k]) => /^extracts\/[A-Za-z0-9_-]+\.parquet$/.test(k)).map(([k, v]) => [k.slice(9, -8), v]))
    if (Object.keys(packaged).length) await api().storePackagedData(project.id, packaged)
    load(project, file.path)
    set({ recents: await api().recentAdd({ path: file.path, name: file.name, openedAt: Date.now() }) })
  } catch (e) {
    set({ dialog: { kind: 'message', title: `Couldn’t open ${file.name}`, body: (e as Error).message } })
  }
}

/**
 * Opens a dashboard file (.simpleviz, as Simple Budget saves one): its tables are Simple Budget's, so it's bound to
 * the profile open there (connecting asks Simple Budget the first time). A file isn't a dashboard kept there:
 * publishing it makes a new one.
 */
async function openPackage(file: OpenedFile) {
  if (!whenClosed({ open: file.path })) return
  try {
    const { pkg } = parsePackage(new TextDecoder().decode(file.data))
    const r = await api().budgetDashboards(get().project?.sources.find(isBudgetSource)?.profileId ?? null)
    const project = projectFromPackage(pkg, r)
    delete project.budgetLinks
    load(project, null, true)
    set({ workspace: 'dashboards' })
    setDash({ active: pkg.home, mode: 'view', selected: [] })
    toast(`Opened “${pkg.name}” with ${r.profileLabel}’s data from Simple Budget.`, 'success')
  } catch (e) {
    set({ dialog: { kind: 'message', title: `Couldn’t open ${file.name}`, body: ipcMessage(e) } })
  }
}

export async function openDialog() {
  const files = await api().openDialog({ name: 'Simple Viz projects and dashboards', extensions: [PROJECT_EXTENSION, 'simpleviz'] })
  if (files.length) await openFiles(files)
}

/** Opens a fresh copy of the example project (sales data, charts, a dashboard). */
export async function openExample() {
  try {
    const path = await api().openExample()
    await openFiles([await api().readFile(path)])
    set({ workspace: 'dashboards' })
  } catch (e) {
    toast(`Couldn’t open the example: ${(e as Error).message}`, 'error')
  }
}

export async function openPath(path: string) {
  try {
    await openFiles([await api().readFile(path)])
  } catch {
    toast('That project was moved or deleted.', 'error')
    set({ recents: await api().recentRemove(path) })
  }
}

export async function continueAfterClose(then: 'close' | 'quit' | 'new' | { open: string } | { budget: string }) {
  closeNow()
  if (then === 'quit') api().confirmClose()
  else if (then === 'new') load(blankProject(), null)
  else if (typeof then === 'object') await ('budget' in then ? openBudgetDashboard(then.budget) : openPath(then.open))
}

const ipcMessage = (e: unknown) => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/** Opens a dashboard from Simple Budget as a new project linked to it (also Simple Budget's "Edit in Simple Viz"). */
export async function openBudgetDashboard(id: string) {
  if (!whenClosed({ budget: id })) return
  try {
    const r = await api().budgetDashboard(get().project?.sources.find(isBudgetSource)?.profileId ?? null, id)
    const { pkg } = parsePackage(r.result.body)
    load(projectFromPackage(pkg, r), null, true)
    set({ workspace: 'dashboards' })
    setDash({ active: pkg.home, mode: 'view', selected: [] })
    toast(`Opened “${pkg.name}” from Simple Budget. Publish it again to update it there.`, 'success')
  } catch (e) {
    toast(ipcMessage(e), 'error')
  }
}

/**
 * Adds a dashboard from Simple Budget to the open project (a new one if none is open): one it keeps (`published`),
 * or one of its own (`native`), whole as a new page, or one of its charts (`tile`) on the dashboard shown, with the
 * filters chosen here. Each add is a new copy; Undo takes it back. Returns what may need a look (what Simple Budget
 * couldn't carry over, names changed here), or null if it wasn't added (the error is shown).
 */
export async function addFromBudget(ref: { published: string } | { native: string; tile?: string; filters?: BudgetFilters }): Promise<string[] | null> {
  try {
    const profile = get().project?.sources.find(isBudgetSource)?.profileId ?? null
    const r = 'published' in ref ? await api().budgetDashboard(profile, ref.published) : await api().budgetConvert(profile, ref.native, ref.tile ?? null, ref.filters ?? null)
    const { pkg } = parsePackage(r.result.body)
    if (!get().project) load(blankProject(pkg.name), null, true)
    const p = get().project!
    const active = useDash.getState().active
    const onto = 'tile' in ref && ref.tile ? (p.dashboards.find((d) => d.id === active) ?? p.dashboards[0])?.id : undefined
    const m = mergePackage(p, pkg, r, onto)
    edit(() => m.project, { engine: true })
    set({ workspace: 'dashboards' })
    setDash({ active: m.page, mode: 'view', selected: [] })
    const where = onto ? `to “${m.project.dashboards.find((d) => d.id === onto)!.name}”` : 'as a new page'
    toast(`Added “${pkg.name}” from Simple Budget ${where}.`, 'success')
    return [...('report' in r.result ? (r.result.report as string[]) : []), ...m.report]
  } catch (e) {
    toast(ipcMessage(e), 'error')
    return null
  }
}

/**
 * Publishes a dashboard (and those it opens) to Simple Budget. Returns what stops it, the conflict when Simple Budget
 * has a newer revision than this project's, or nothing once published (the project then links to it).
 */
export async function publishToBudget(dashId: string, o: { home: boolean; copy: boolean; resetViewers: boolean; overwrite?: number }): Promise<{ problems: string[] } | { conflict: { revision: number; updatedAt: string; savedBy: string } } | null> {
  const p = get().project
  if (!p) return null
  const { pkg, problems } = budgetPackage(p, dashId, { appVersion: await api().appVersion(), relations: get().relations, home: o.home, copy: o.copy })
  if (problems.length) return { problems }
  // Overwrite: publish over the revision Simple Budget has now.
  if (o.overwrite !== undefined) {
    pkg.baseRevision = o.overwrite || undefined
    pkg.revision = o.overwrite + 1
  }
  const profile = p.sources.find(isBudgetSource)!.profileId
  try {
    const r = await api().budgetPublish(profile, pkg, o.resetViewers)
    if ('conflict' in r.result) return { conflict: r.result.conflict }
    const link = { profileId: r.profileId, dashboardId: pkg.id, revision: r.result.revision }
    edit((q) => ({ ...q, budgetLinks: { ...q.budgetLinks, [dashId]: link } }), { undoable: false, engine: false })
    toast(`Published to Simple Budget (revision ${r.result.revision}).${r.result.problems.length ? ` ${r.result.problems.join(' ')}` : ''}`, 'success')
    return null
  } catch (e) {
    return { problems: [ipcMessage(e)] }
  }
}

export function closeNow() {
  const p = get().project
  if (p) void api().recoveryRemove(p.id)
  past.length = 0
  future.length = 0
  clearInterval(periodic)
  set({ project: null, path: null, dirty: false, status: 'saved', workspace: 'home', relations: [], sources: {} })
  void api().watchFiles([])
}

export function closeProject() {
  if (whenClosed('close')) closeNow()
}

export function requestQuit() {
  if (whenClosed('quit')) api().confirmClose()
}

export async function save(as = false): Promise<boolean> {
  const s = get()
  const p = s.project
  if (!p) return false
  let path = s.path
  let project = p
  if (!path || as) {
    path = await api().saveDialog(`${p.title}.${PROJECT_EXTENSION}`, [PROJECT_EXTENSION])
    if (!path) return false
    const title = titleFrom(path.split(/[\\/]/).pop()!)
    // Save As makes a separate project: its own id, so its cache doesn't collide with the original's.
    project = { ...p, title, id: as && s.path ? newId() : p.id }
  }
  set({ status: 'saving' })
  try {
    await api().writeFile(path, packProject(project))
    const changedId = project.id !== p.id
    // "Saved" only once the recent-files entry is on disk too (quitting right after a save keeps it).
    const recents = await api().recentAdd({ path, name: path.split(/[\\/]/).pop()!, openedAt: Date.now() }).catch(() => get().recents)
    set({ project, path, dirty: false, status: 'saved', saveError: undefined, recents })
    void api().recoveryRemove(p.id)
    if (changedId) void configureEngine()
    return true
  } catch (e) {
    set({ status: 'error', saveError: (e as Error).message })
    toast(`Couldn’t save: ${(e as Error).message}`, 'error')
    return false
  }
}

/** Saves a copy of the project with its data inside (Parquet), to open on a computer without the sources. */
export async function savePortable(): Promise<boolean> {
  const p = get().project
  if (!p) return false
  const path = await api().saveDialog(`${p.title} (with data).${PROJECT_EXTENSION}`, [PROJECT_EXTENSION])
  if (!path) return false
  try {
    const data = await api().packageData(p.sources.flatMap((s) => s.tables.map((t) => ({ sourceId: s.id, ref: t.ref, alias: t.alias }))))
    const extras = Object.fromEntries(Object.entries(data).map(([k, v]) => [`extracts/${k}.parquet`, v]))
    await api().writeFile(path, packProject(p, extras))
    const missing = p.sources.flatMap((s) => s.tables).length - Object.keys(data).length
    toast(`Saved a portable copy with the data of ${Object.keys(data).length} table${Object.keys(data).length === 1 ? '' : 's'}${missing ? ` (${missing} live or not yet loaded: not included)` : ''}`, 'success')
    return true
  } catch (e) {
    toast(`Couldn’t save the portable copy: ${(e as Error).message}`, 'error')
    return false
  }
}

let recoveryTimer: ReturnType<typeof setTimeout> | undefined
let autosaveTimer: ReturnType<typeof setTimeout> | undefined

function scheduleBackground() {
  const { settings } = get()
  clearTimeout(recoveryTimer)
  recoveryTimer = setTimeout(() => {
    const { project, path, dirty } = get()
    if (project && dirty) void api().recoveryWrite(project.id, JSON.stringify({ title: project.title, path, project }))
  }, settings.recoveryIntervalSec * 1000)
  clearTimeout(autosaveTimer)
  if (settings.autosave && get().path)
    autosaveTimer = setTimeout(() => {
      if (get().dirty && get().path) void save()
    }, settings.autosaveIntervalSec * 1000)
}

export async function restoreRecovery(r: RecoveryEntry) {
  try {
    const { path, project } = JSON.parse(r.payload) as { path: string | null; project: Project }
    if (!whenClosed('close')) return
    load(project, path, true)
    set({ recovery: get().recovery.filter((x) => x.id !== r.id) })
  } catch {
    toast('That recovered project is damaged.', 'error')
  }
}

export async function discardRecovery(id: string) {
  await api().recoveryRemove(id)
  set({ recovery: get().recovery.filter((x) => x.id !== id) })
}

// ---------------------------------------------------------------- sources and datasets

/** Every name SQL can use in this project (source tables and datasets), lower case. */
export const usedNames = (p: Project = get().project!): Set<string> => relationNames(p)
export { uniqueAlias }


/** Adds data files: flat files directly, spreadsheets through the sheet picker (all sheets if there is one). */
export async function addFiles(paths: string[]) {
  if (!get().project) load(blankProject(), null, true)
  for (const path of paths) {
    const name = path.split(/[\\/]/).pop()!
    const ext = name.split('.').pop()!.toLowerCase()
    if (['sqlite', 'sqlite3', 'db', 'duckdb'].includes(ext)) {
      await addDatabaseFile(path, ext === 'duckdb' ? 'duckdb' : 'sqlite')
      continue
    }
    const format = FILE_FORMATS[ext]
    if (!format) {
      toast(`${name}: this kind of file can’t be added as data.`, 'error')
      continue
    }
    if (isSheetFormat(format)) {
      try {
        const tables = await api().sheetTables(path)
        const sheets = tables.filter((t) => t.kind === 'sheet')
        if (tables.length === 1 || (sheets.length === 1 && tables.every((t) => t.kind === 'sheet'))) addSource(fileSource(path, format, [tables[0].ref]))
        else set({ dialog: { kind: 'sheet-picker', path } })
      } catch (e) {
        // A password-protected workbook: the sheet picker asks for the password.
        if (/protected with a password/i.test((e as Error).message)) set({ dialog: { kind: 'sheet-picker', path } })
        else toast(`${name}: ${(e as Error).message}`, 'error')
      }
      continue
    }
    addSource(fileSource(path, format, [undefined]))
  }
  set({ workspace: 'data' })
}

export function fileSource(path: string, format: FileSource['format'], refs: (string | undefined)[]): FileSource {
  const name = path.split(/[\\/]/).pop()!
  const base = titleFrom(name)
  const taken = usedNames()
  const tables = refs.map((ref) => {
    // A sheet is named after itself (Transactions → transactions); the file name is added only to avoid a clash.
    const alias = ref ? (taken.has(toAlias(ref)) ? uniqueAlias(`${base}_${ref}`, taken) : uniqueAlias(ref, taken)) : uniqueAlias(base, taken)
    taken.add(alias)
    return { alias, ref }
  })
  return { id: newId(), kind: 'file', name, format, path, tables, refresh: { ...DEFAULT_REFRESH } }
}

async function addDatabaseFile(path: string, kind: 'sqlite' | 'duckdb') {
  const id = newId()
  const draft: Source = { id, kind, name: path.split(/[\\/]/).pop()!, path, tables: [], mode: 'extract', timeoutSec: get().settings.refreshTimeoutSec, refresh: { ...DEFAULT_REFRESH } }
  try {
    const names = await api().connectionTables({ source: draft })
    const taken = usedNames()
    const tables = names.map((n) => {
      const alias = uniqueAlias(n.split('.').pop()!, taken)
      taken.add(alias)
      return { alias, ref: n }
    })
    addSource({ ...draft, tables })
  } catch (e) {
    toast((e as Error).message, 'error')
  }
}

const BUDGET_MODEL = 'Simple Budget'

/** A model of the Simple Budget tables a project reads, from the keys Simple Budget declares. Relationships that would
 *  make a loop (three transaction tables sharing accounts, categories within categories) are left out: a model is a tree. */
export function budgetModel(src: BudgetSource, rels: { from: [string, string]; to: [string, string] }[], id = newId()): Model | null {
  const alias = new Map(src.tables.map((t) => [t.ref!, t.alias]))
  const relationships: Model['relationships'] = []
  for (const r of rels) {
    const left = alias.get(r.from[0])
    const right = alias.get(r.to[0])
    if (!left || !right) continue
    const next = { id: newId(), left, leftField: r.from[1], right, rightField: r.to[1] }
    if (!modelProblems({ id, name: BUDGET_MODEL, tables: [], relationships: [...relationships, next] }).length) relationships.push(next)
  }
  if (!relationships.length) return null
  const names = [...new Set(relationships.flatMap((r) => [r.left, r.right]))]
  return { id, name: BUDGET_MODEL, tables: names.map((name, i) => ({ name, x: i ? 340 : 40, y: i ? 40 + (i - 1) * 110 : 40 })), relationships }
}

/** Adds Simple Budget's tables, or changes the ones an existing Simple Budget source reads (one per project). */
export function connectBudget(o: { profileId: string; profileLabel: string; relationships?: { from: [string, string]; to: [string, string] }[] }, refs: string[]) {
  if (!get().project) load(blankProject('Simple Budget'), null, true)
  const p = get().project!
  const existing = p.sources.find(isBudgetSource)
  const keep = existing?.tables.filter((t) => refs.includes(t.ref!)) ?? []
  const taken = usedNames({ ...p, sources: p.sources.filter((s) => s !== existing) })
  keep.forEach((t) => taken.add(t.alias.toLowerCase()))
  const fresh = refs.filter((r) => !keep.some((t) => t.ref === r)).map((ref) => {
    const alias = uniqueAlias(ref, taken)
    taken.add(alias.toLowerCase())
    return { alias, ref }
  })
  const src: BudgetSource = { id: existing?.id ?? newId(), kind: 'simple-budget', name: `Simple Budget (${o.profileLabel})`, profileId: o.profileId, profileLabel: o.profileLabel, tables: [...keep, ...fresh], refresh: { onOpen: true, watch: false, onFocus: false, everyMin: 0 } }
  const model = budgetModel(src, o.relationships ?? [], p.models.find((m) => m.name === BUDGET_MODEL)?.id)
  if (model) edit((q) => ({ ...q, models: [...q.models.filter((m) => m.id !== model.id), model] }), { undoable: false })
  if (existing) {
    edit((q) => ({ ...q, sources: q.sources.map((s) => (s.id === existing.id ? src : s)) }))
    toast(`${src.name} reads ${src.tables.map((t) => t.alias).join(', ')}`, 'success')
  } else addSource(src)
}

export function addSource(src: Source) {
  edit((p) => ({ ...p, sources: [...p.sources, src] }))
  toast(`Added ${src.name}: ${src.tables.map((t) => t.alias).join(', ')}`, 'success')
}

export function updateSource(id: string, patch: Partial<Source>) {
  edit((p) => ({ ...p, sources: p.sources.map((s) => (s.id === id ? ({ ...s, ...patch } as Source) : s)) }))
}

export function removeSource(id: string) {
  edit((p) => ({ ...p, sources: p.sources.filter((s) => s.id !== id) }))
  void api().credentialSet(id, null)
}

export function saveDataset(d: Omit<Dataset, 'id'> & { id?: string }): Dataset {
  // Every field is kept (a visual transform's input and steps too); undefined ones are dropped.
  const ds = Object.fromEntries(Object.entries({ ...d, id: d.id ?? newId() }).filter(([, v]) => v !== undefined)) as unknown as Dataset
  edit((p) => ({ ...p, datasets: p.datasets.some((x) => x.id === ds.id) ? p.datasets.map((x) => (x.id === ds.id ? ds : x)) : [...p.datasets, ds] }))
  return ds
}

export function removeDataset(id: string) {
  edit((p) => ({ ...p, datasets: p.datasets.filter((d) => d.id !== id) }))
}

/** Sets a parameter's current value (kept in the project, like Tableau's). */
export function setParam(name: string, value: unknown) {
  edit((p) => ({ ...p, params: p.params.map((x) => (x.name.toLowerCase() === name.toLowerCase() ? { ...x, value: coerceParam(x, value) } : x)) }))
}

/** Replaces a set's members (a set action), regenerating its formula. */
export function setSetValues(name: string, values: (string | number | boolean)[]) {
  edit((p) => ({ ...p, calcs: p.calcs.map((c) => (c.set && c.name.toLowerCase() === name.toLowerCase() ? { ...c, set: { field: c.set.field, values }, formula: setFormula(c.set.field, values) } : c)) }))
}
