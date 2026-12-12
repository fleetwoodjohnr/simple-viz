// Simple Budget as a live source (docs/SIMPLE_SUITE_LINK.md), against a stand-in that speaks Simple Budget's side of
// the link: connect from Home, pick tables, see them; a change in Simple Budget reloads only that table; locking and
// revoking show why the data is gone; nothing from Simple Budget lands in the project, a saved file or the cache.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { test, expect, launch, quit } from './helpers'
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

  await quit(app)
  // Simple Budget's rows were only ever in memory: not in the cache, the recovery copies or anything else on disk.
  const leaks = filesUnder(userData).filter((f) => readFileSync(f).includes('Zebra Cafe'))
  expect(leaks).toEqual([])
})

test('a refused or missing Simple Budget says what to do', async () => {
  await budget.stop()
  const { app, page } = await launch({ env: { SIMPLE_SUITE_DIR: budget.dir } })
  await page.getByTestId('start-budget').click()
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Simple Budget')
  await quit(app)
})
