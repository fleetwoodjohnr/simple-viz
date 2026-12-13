// Simple Budget as a live source (docs/SIMPLE_SUITE_LINK.md), against a stand-in that speaks Simple Budget's side of
// the link: connect from Home, pick tables, see them; a change in Simple Budget reloads only that table; locking and
// revoking show why the data is gone; nothing from Simple Budget lands in the project, a saved file or the cache.
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { test, expect, launch, quit, stubDialogs, tempDir } from './helpers'
import { FakeBudget } from './fake-budget'

let budget: FakeBudget
test.beforeEach(async () => {
  budget = new FakeBudget()
  await budget.start()
})
test.afterEach(() => budget.stop())

function filesUnder(dir: string): string[] {
  try {
    return readdirSync(dir, { recursive: true }).map((f) => path.join(dir, String(f))).filter((p) => statSync(p).isFile())
  } catch {
    return []
  }
}

/** Reads a file, waiting while Windows still has it locked by the app that just quit (EBUSY). Any other error fails. */
async function readWhenFree(f: string): Promise<Buffer> {
  for (let i = 0; ; i++) {
    try {
      return readFileSync(f)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EBUSY' || i >= 50) throw e
      await new Promise((r) => setTimeout(r, 200))
    }
  }
}

test('connect to Simple Budget, read live tables, follow its changes, lock and disconnect', async () => {
  const { app, page, userData } = await launch({ env: { SIMPLE_SUITE_DIR: budget.dir } })
  await page.getByTestId('start-budget').click()
  await expect(page.getByRole('dialog')).toContainText('Connected to “Demo data”')
  await expect(page.getByRole('dialog').getByRole('checkbox')).toHaveCount(2)
  // Only the transactions.
  await page.getByRole('dialog').getByRole('checkbox').nth(1).uncheck()
  await page.getByTestId('budget-add').click()

  await page.getByTestId('relation-transactions').click()
  await expect(page.getByTestId('relation-rows')).toHaveText('3 rows', { timeout: 20_000 })
  await expect(page.getByTestId('refresh-status')).toHaveAttribute('data-state-summary', 'ok')
  // Money arrives as cents and shows as exact dollars.
  await expect(page.getByText('83.99').first()).toBeVisible()
  expect(budget.log).toContain('read transactions')
  expect(budget.log).not.toContain('read accounts')

  // A sync in Simple Budget: the pending one posted at a different amount.
  const reads = budget.log.filter((l) => l === 'read transactions').length
  budget.change('transactions', [
    ['2026-12-01', 'Zebra Cafe', 'Posted', 1_250, 1, 'card'],
    ['2026-12-02', 'Grocer', 'Posted', 8_399, 2, 'card'],
    ['2026-12-10', 'Zebra Cafe', 'Posted', 6_000, 3, 'card'],
    ['2026-12-10', 'Bookshop', 'Posted', 2_000, 4, 'card']
  ])
  await expect(page.getByTestId('relation-rows')).toHaveText('4 rows', { timeout: 20_000 })
  expect(budget.log.filter((l) => l === 'read transactions').length).toBe(reads + 1)
  // A table the project doesn't read changes: nothing is read.
  budget.change('accounts', [['card', 1]])
  await page.waitForTimeout(500)
  expect(budget.log).not.toContain('read accounts')

  // Nothing from Simple Budget in the project or its saved file.
  const project = await page.evaluate(() => JSON.stringify((window as any).__sv.get().project))
  expect(project).toContain('"kind":"simple-budget"')
  expect(project).not.toContain('Zebra Cafe')
  expect(project).not.toContain(budget.token)

  // Simple Budget locks: the data is gone and the reason shown; unlocking brings it back.
  budget.lock()
  await expect(page.getByTestId('refresh-status')).toHaveAttribute('data-state-summary', 'error', { timeout: 10_000 })
  await page.getByTestId('refresh-status').click()
  await expect(page.getByText('Simple Budget is locked')).toBeVisible()
  await page.keyboard.press('Escape')
  budget.unlock()
  await expect(page.getByTestId('refresh-status')).toHaveAttribute('data-state-summary', 'ok', { timeout: 20_000 })

  // Disconnected from Simple Budget's settings: Simple Viz stops and says how to ask again.
  budget.revoke()
  await expect(page.getByTestId('refresh-status')).toHaveAttribute('data-state-summary', 'error', { timeout: 10_000 })
  await page.getByTestId('refresh-status').click()
  await expect(page.getByText('Simple Budget disconnected Simple Viz')).toBeVisible()
  await page.keyboard.press('Escape')
  // Reconnect: Simple Budget asks again, and the project keeps reading the same tables.
  await page.getByTestId('source-menu').click()
  await page.getByTestId('budget-tables').click()
  await expect(page.getByRole('dialog').getByRole('checkbox').nth(0)).toBeChecked()
  await expect(page.getByRole('dialog').getByRole('checkbox').nth(1)).not.toBeChecked()
  // …and the accounts too: with two related tables comes a model, without the relationship that loops.
  await page.getByRole('dialog').getByRole('checkbox').nth(1).check()
  await page.getByTestId('budget-add').click()
  await expect(page.getByTestId('refresh-status')).toHaveAttribute('data-state-summary', 'ok', { timeout: 20_000 })
  await expect(page.getByTestId('relation-rows')).toHaveText('4 rows', { timeout: 20_000 })
  await expect.poll(() => budget.log.includes('read accounts')).toBe(true)
  const models = await page.evaluate(() => (window as any).__sv.get().project.models)
  expect(models).toMatchObject([{ name: 'Simple Budget', relationships: [{ left: 'transactions', leftField: 'account_id', right: 'accounts', rightField: 'id' }] }])
  expect(models[0].relationships).toHaveLength(1)

  const main = app.process()
  const exited = main.exitCode !== null ? Promise.resolve() : new Promise((r) => main.once('exit', r))
  await quit(app)
  await exited
  // Simple Budget's rows were only ever in memory: not in the cache, the recovery copies or anything else on disk.
  const leaks: string[] = []
  for (const f of filesUnder(userData)) if ((await readWhenFree(f)).includes('Zebra Cafe')) leaks.push(f)
  expect(leaks).toEqual([])
})

test('a refused or missing Simple Budget says what to do', async () => {
  await budget.stop()
  const { app, page } = await launch({ env: { SIMPLE_SUITE_DIR: budget.dir } })
  await page.getByTestId('start-budget').click()
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Simple Budget')
  await quit(app)
})

test('publish a dashboard to Simple Budget, update it, settle a conflict and open it back', async () => {
  const { app, page } = await launch({ env: { SIMPLE_SUITE_DIR: budget.dir } })
  await page.getByTestId('start-budget').click()
  await expect(page.getByRole('dialog')).toContainText('Connected to “Demo data”')
  await page.getByTestId('budget-add').click()
  await page.getByTestId('relation-transactions').click()
  await expect(page.getByTestId('relation-rows')).toHaveText('3 rows', { timeout: 20_000 })
  // A chart of spending by merchant on a dashboard.
  await page.evaluate(() => {
    const sv = (window as any).__sv
    sv.P.edit((p: any) => ({
      ...p,
      charts: [{ id: 'c1', name: 'By merchant', dataset: 'transactions', type: 'bar', enc: { x: [{ field: 'merchant' }], y: [{ field: 'spending', agg: 'sum' }], detail: [], tooltip: [] }, filters: [], options: {}, updatedAt: 1 }],
      dashboards: [{ id: 'd1', name: 'Spending', size: { mode: 'fit', w: 1200, h: 800 }, items: [{ id: 'i1', kind: 'chart', chartId: 'c1', x: 0, y: 0, w: 600, h: 400 }], actions: [], updatedAt: 1 }]
    }))
    sv.set({ workspace: 'dashboards' })
  })
  const publish = async () => {
    await page.getByTestId('dashboard-export').click()
    await page.getByTestId('publish-budget').click()
    await page.getByTestId('budget-publish-go').click()
  }
  await publish()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect.poll(() => budget.dashboards.size).toBe(1)
  const [id, first] = [...budget.dashboards][0]
  expect(first.revision).toBe(1)
  // The design only: no rows, no paths, no token.
  const body = JSON.stringify(first.packages[0])
  expect(body).toContain('"format":"simple-viz-dashboard"')
  expect(body).not.toMatch(/Zebra Cafe|Grocer/)
  expect(body).not.toContain(budget.token)
  expect(await page.evaluate(() => (window as any).__sv.get().project.budgetLinks)).toEqual({ d1: { profileId: budget.profileId, dashboardId: id, revision: 1 } })

  // Publishing again updates the same dashboard.
  await publish()
  await expect.poll(() => budget.dashboards.get(id)!.revision).toBe(2)
  expect(budget.dashboards.size).toBe(1)

  // It changed in Simple Budget meanwhile: Simple Viz says so, and Overwrite publishes over that revision.
  budget.touch(id)
  await publish()
  await expect(page.getByRole('dialog')).toContainText('This dashboard changed in Simple Budget')
  await expect(page.getByRole('dialog')).toContainText('revision 3')
  await page.getByTestId('budget-conflict-overwrite').click()
  await expect.poll(() => budget.dashboards.get(id)!.revision).toBe(4)
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // Open it back from Simple Budget: a new project reading the same tables, linked to revision 4.
  await page.evaluate(() => (window as any).__sv.set({ dirty: false }))
  await page.evaluate(() => (window as any).__sv.runCommand('file.openBudget'))
  await page.getByTestId('budget-open-Spending').click()
  await expect.poll(() => page.evaluate(() => (window as any).__sv.get().project?.title)).toBe('Spending')
  await expect.poll(() => page.evaluate(() => (window as any).__sv.get().project?.budgetLinks)).toEqual({ d1: { profileId: budget.profileId, dashboardId: id, revision: 4 } })
  const project = await page.evaluate(() => (window as any).__sv.get().project)
  expect(project.sources).toMatchObject([{ kind: 'simple-budget', profileId: budget.profileId, tables: [{ alias: 'transactions', ref: 'transactions' }] }])
  expect(project.charts.map((c: { id: string }) => c.id)).toEqual(['c1'])
  await quit(app)
})

test('Simple Budget’s “Edit in Simple Viz” opens its dashboard', async () => {
  budget.dashboards.set('dash-from-budget', {
    revision: 2,
    savedBy: 'Simple Viz',
    packages: [{ format: 'simple-viz-dashboard', schemaVersion: 1, id: 'dash-from-budget', revision: 2, name: 'Bills', createdAt: 1, updatedAt: 1, app: { name: 'Simple Viz', version: '0.4.0' }, engine: { version: '1.0.0', requires: '1.0.0' }, home: 'd1', dashboards: [{ id: 'd1', name: 'Bills', size: { mode: 'fit', w: 1200, h: 800 }, items: [], actions: [], updatedAt: 1 }], charts: [], calcs: [], params: [], hierarchies: [], datasets: [], models: [], maps: [], requires: { source: 'simple-budget', tables: [{ name: 'accounts', columns: [{ name: 'id', type: 'VARCHAR' }] }] } }]
  })
  // Paired before (the token is in the keychain): connect once so it's stored.
  const { app, page, userData } = await launch({ env: { SIMPLE_SUITE_DIR: budget.dir } })
  await page.getByTestId('start-budget').click()
  await page.getByTestId('budget-add').click()
  await quit(app)
  const second = await launch({ userData, env: { SIMPLE_SUITE_DIR: budget.dir }, args: ['--budget-dashboard=dash-from-budget'] })
  await expect.poll(() => second.page.evaluate(() => (window as any).__sv.get().project?.title)).toBe('Bills')
  await expect.poll(() => second.page.evaluate(() => (window as any).__sv.get().workspace)).toBe('dashboards')
  await quit(second.app)
})

test('Simple Budget’s dashboards and charts are added to the open project, a chart again and again with its own filters', async () => {
  // Paired before (the token is in the keychain).
  const { app, page, userData } = await launch({ env: { SIMPLE_SUITE_DIR: budget.dir } })
  await page.getByTestId('start-budget').click()
  await page.getByTestId('budget-add').click()
  await quit(app)
  // Simple Budget's "Open in Simple Viz → Add to the open project": with nothing open, a project with it as a page.
  const { app: app2, page: page2 } = await launch({ userData, env: { SIMPLE_SUITE_DIR: budget.dir }, args: ['--budget-add=overview'] })
  const sv = () => page2.evaluate(() => { const g = (window as any).__sv.get(); return { workspace: g.workspace, dashboards: g.project?.dashboards.map((d: any) => [d.name, d.items.map((i: any) => i.chartId)]), charts: g.project?.charts.map((c: any) => [c.id, c.name, c.dataset, c.filters]), links: g.project?.budgetLinks ?? null } })
  await expect.poll(async () => (await sv()).dashboards?.length).toBe(1)
  await page2.getByRole('button', { name: 'OK' }).click() // what didn't carry over
  let p = await sv()
  expect(p.workspace).toBe('dashboards')
  expect(p.charts.map((c: any) => c[1])).toEqual(['Spending by merchant', 'Balance'])
  expect(p.dashboards[0][1]).toEqual(p.charts.map((c: any) => c[0]))
  expect(p.links).toBeNull()
  // Add from Simple Budget: one chart onto that dashboard, twice, each with its own accounts.
  await page2.evaluate(() => (window as any).__sv.runCommand('file.addBudget'))
  await page2.getByTestId('budget-add-chart-Spending by merchant').click()
  for (const account of ['Card', 'Checking']) {
    await page2.getByRole('group', { name: 'Accounts' }).getByLabel(account).check()
    await page2.getByTestId('budget-add-chart-go').click()
    // What didn't carry over is shown in the dialog, which stays open for the next add.
    await expect(page2.getByTestId('budget-add-notes')).toContainText('comparison')
    await page2.getByRole('group', { name: 'Accounts' }).getByLabel(account).uncheck()
  }
  await expect.poll(async () => (await sv()).charts.length).toBe(4)
  p = await sv()
  expect(p.dashboards.length).toBe(1)
  expect(p.dashboards[0][1].length).toBe(4)
  expect(p.charts.slice(2).map((c: any) => [c[1], c[3][0].values])).toEqual([['Spending by merchant 2', ['Card']], ['Spending by merchant 3', ['Checking']]])
  expect(budget.converts.slice(1)).toEqual([
    { dashboard: 'overview', tile: 't1', filters: { accounts: ['Card'] } },
    { dashboard: 'overview', tile: 't1', filters: { accounts: ['Checking'] } }
  ])
  // Undo takes the last one back.
  await page2.evaluate(() => (window as any).__sv.P.undo())
  expect((await sv()).charts.length).toBe(3)
  await quit(app2)
})

test('an older Simple Budget still offers what was published to it', async () => {
  budget.old = true
  const { app, page } = await launch({ env: { SIMPLE_SUITE_DIR: budget.dir } })
  await page.getByTestId('start-budget').click()
  await page.getByTestId('budget-add').click()
  await page.evaluate(() => (window as any).__sv.runCommand('file.addBudget'))
  await expect(page.getByRole('dialog')).toContainText('Update Simple Budget to add its own dashboards and charts here.')
  await expect(page.getByRole('dialog')).toContainText('Published from Simple Viz')
  await quit(app)
})

test('a dashboard file (.simpleviz) opens with Simple Budget’s data, as a new dashboard there', async () => {
  const file = path.join(tempDir(), 'Bills.simpleviz')
  writeFileSync(file, JSON.stringify({ format: 'simple-viz-dashboard', schemaVersion: 1, id: 'dash-in-a-file', revision: 4, name: 'Bills', createdAt: 1, updatedAt: 1, app: { name: 'Simple Budget', version: '0.4.0' }, engine: { version: '1.0.0', requires: '1.0.0' }, home: 'd1', dashboards: [{ id: 'd1', name: 'Bills', size: { mode: 'fit', w: 1200, h: 800 }, items: [], actions: [], updatedAt: 1 }], charts: [], calcs: [], params: [], hierarchies: [], datasets: [], models: [], maps: [], requires: { source: 'simple-budget', tables: [{ name: 'accounts', columns: [{ name: 'id', type: 'VARCHAR' }] }] } }))
  // Paired before (the token is in the keychain).
  const { app, page, userData } = await launch({ env: { SIMPLE_SUITE_DIR: budget.dir } })
  await page.getByTestId('start-budget').click()
  await page.getByTestId('budget-add').click()
  await quit(app)
  const second = await launch({ userData, env: { SIMPLE_SUITE_DIR: budget.dir } })
  await stubDialogs(second.app, { open: [file] })
  await second.page.evaluate(() => (window as any).__sv.runCommand('file.open'))
  await expect.poll(() => second.page.evaluate(() => (window as any).__sv.get().project?.title)).toBe('Bills')
  const p = await second.page.evaluate(() => { const g = (window as any).__sv.get(); return { workspace: g.workspace, links: g.project.budgetLinks ?? null, budget: g.project.sources.filter((s: { kind: string }) => s.kind === 'simple-budget').length } })
  expect(p).toEqual({ workspace: 'dashboards', links: null, budget: 1 })
  await quit(second.app)
})
