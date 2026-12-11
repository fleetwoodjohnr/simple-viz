// Charts shared with Simple Budget through .svisual files (docs/SIMPLE_VISUAL_FORMAT.md): a file Simple Budget
// published becomes a source and a chart; a chart published here is written, kept up to date, and written only where
// the user picked.
import { copyFileSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { test, expect, launch, quit, stubDialogs, fixture, tempDir } from './helpers'

const read = (p: string) => JSON.parse(readFileSync(p, 'utf8'))

test('add a chart from Simple Budget, publish one back, and keep it up to date', async () => {
  const dir = tempDir()
  const from = path.join(dir, 'Spending.svisual')
  copyFileSync(fixture('svisual/ok-budget.svisual'), from)
  const out = path.join(dir, 'Spending for Budget.svisual')
  const { app, page } = await launch()

  await page.getByTestId('new-project').click()
  await stubDialogs(app, { open: [from], save: out })
  await page.getByTestId('add-data').click()
  await page.getByTestId('add-visual').click()
  // A chart drawn the way the file says (a stacked bar of spending by month and category).
  await expect(page.getByTestId('chart-name')).toHaveValue('Spending by month')
  await expect(page.getByTestId('chart-canvas').getByTestId('echart')).toBeVisible({ timeout: 20_000 })

  await page.getByRole('button', { name: 'Export' }).click()
  await page.getByTestId('publish-budget').click()
  await expect(page.getByRole('heading', { name: 'Published for Simple Budget' })).toBeVisible()
  await page.getByRole('button', { name: 'OK' }).click()
  await expect.poll(() => existsSync(out)).toBe(true)
  const v = read(out)
  expect([v.format, v.version, v.chart, v.source.app]).toEqual(['simple-visual', 1, 'stacked-bar', 'Simple Viz'])
  expect(v.columns.map((c: { name: string; role: string }) => [c.name, c.role]).slice(0, 2)).toEqual([['Month', 'dimension'], ['Category', 'dimension']])
  expect(v.columns.slice(2).map((c: { role: string }) => c.role)).toEqual(['measure', 'measure'])
  if (process.platform !== 'win32') expect(statSync(out).mode & 0o777).toBe(0o600)

  // Simple Budget writes new numbers: the source refreshes and the published file follows.
  writeFileSync(from, readFileSync(from, 'utf8').replace('412.35', '1000'))
  await expect.poll(() => JSON.stringify(read(out).rows), { timeout: 30_000 }).toContain('"Groceries",1000,')

  // The window can't write a chart file anywhere the user didn't pick.
  const elsewhere = path.join(dir, 'elsewhere.svisual')
  const refused = await page.evaluate((p) => window.simpleViz.visualWrite(p, '{}').then(() => 'written', (e: Error) => e.message), elsewhere)
  expect(refused).toMatch(/Publish for Simple Budget again/)
  expect(existsSync(elsewhere)).toBe(false)

  await quit(app)
})
