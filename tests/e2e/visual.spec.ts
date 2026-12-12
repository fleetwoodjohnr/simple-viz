// Charts shared with Simple Budget through .svisual files (docs/SIMPLE_VISUAL_FORMAT.md) are retired: nothing
// offers a new one, and links made before keep working. A file Simple Budget published stays a source that refreshes
// when the file changes; a chart published here stays written, kept up to date, only where the user picked, and can
// be stopped.
import { copyFileSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { test, expect, launch, quit, stubDialogs, fixture, tempDir } from './helpers'

const read = (p: string) => JSON.parse(readFileSync(p, 'utf8'))

test('links made before .svisual was retired keep working; no new one is offered', async () => {
  const dir = tempDir()
  const from = path.join(dir, 'Spending.svisual')
  copyFileSync(fixture('svisual/ok-budget.svisual'), from)
  const out = path.join(dir, 'Spending for Budget.svisual')
  const { app, page, userData } = await launch()

  await page.getByTestId('new-project').click()
  await page.getByTestId('add-data').click()
  await expect(page.getByTestId('add-file')).toBeVisible()
  await expect(page.getByTestId('add-visual')).toHaveCount(0)
  await page.keyboard.press('Escape')

  // The links, made as before: the file picked as a source (the dialog no longer lists .svisual files), and a chart
  // published to a file picked in the save dialog (the only kind of path the window may write).
  await stubDialogs(app, { open: [from], save: out })
  await page.getByTestId('add-data').click()
  await page.getByTestId('add-file').click()
  await expect(page.getByTestId('relation-spending')).toContainText('cols', { timeout: 20_000 })
  await page.evaluate(
    async ([from, out]) => {
      const sv = (window as any).__sv
      const src = sv.get().project.sources.find((s: { path?: string }) => s.path === from)
      const target = await (window as any).simpleViz.visualPickTarget('Spending for Budget')
      if (target !== out) throw new Error(`picked ${target}`)
      const chart = { id: 'linked', name: 'Spending by month', dataset: src.tables[0].alias, type: 'bar', enc: { x: [{ field: 'Month' }], y: [{ field: 'Spending', agg: 'sum' }], color: { field: 'Category' }, detail: [], tooltip: [] }, filters: [], options: { stack: 'stacked' }, publish: { path: out }, updatedAt: Date.now() }
      sv.P.edit((p: any) => ({ ...p, charts: [...p.charts, chart] }))
    },
    [from, out]
  )
  await expect(page.getByTestId('visual-retired')).toBeVisible()

  // Simple Budget writes new numbers: the source refreshes and the published file follows.
  writeFileSync(from, readFileSync(from, 'utf8').replace('412.35', '1000'))
  await expect.poll(() => existsSync(out) && JSON.stringify(read(out).rows), { timeout: 30_000 }).toContain('1000')
  const v = read(out)
  expect([v.format, v.version, v.source.app]).toEqual(['simple-visual', 1, 'Simple Viz'])
  if (process.platform !== 'win32') expect(statSync(out).mode & 0o777).toBe(0o600)

  // The window can't write a chart file anywhere the user didn't pick.
  const elsewhere = path.join(dir, 'elsewhere.svisual')
  const refused = await page.evaluate((p) => window.simpleViz.visualWrite(p, '{}').then(() => 'written', (e: Error) => e.message), elsewhere)
  expect(refused).toMatch(/Publish for Simple Budget again/)
  expect(existsSync(elsewhere)).toBe(false)

  // The chart's Export menu only stops it, and says what replaces it.
  await page.evaluate(() => (window as any).__sv.runCommand('nav.charts'))
  await page.getByText('Spending by month').first().click()
  await page.getByRole('button', { name: 'Export' }).click()
  await expect(page.getByTestId('publish-budget')).toHaveText('Stop publishing for Simple Budget')
  await page.getByTestId('publish-budget-live').click()
  await expect(page.getByRole('dialog').getByText(/Publish to Simple Budget…/)).toBeVisible()
  await page.getByRole('button', { name: 'OK' }).click()
  await page.getByRole('button', { name: 'Export' }).click()
  await page.getByTestId('publish-budget').click()
  await expect(page.getByText('No longer published for Simple Budget')).toBeVisible()
  await page.getByRole('button', { name: 'Export' }).click()
  await expect(page.getByTestId('publish-budget')).toHaveCount(0)
  await page.keyboard.press('Escape')

  // A project saved before 0.4.0 with such a source opens again: the file is still read, and says what replaces it.
  const project = path.join(dir, 'Linked before.sviz')
  await stubDialogs(app, { save: project })
  await page.evaluate(() => (window as any).__sv.runCommand('file.save'))
  await expect.poll(() => existsSync(project)).toBe(true)
  await quit(app)
  const again = await launch({ userData })
  await stubDialogs(again.app, { open: [project] })
  await again.page.evaluate(() => (window as any).__sv.runCommand('file.open'))
  await again.page.evaluate(() => (window as any).__sv.runCommand('nav.data'))
  await expect(again.page.getByTestId('relation-spending')).toContainText('cols', { timeout: 20_000 })
  await expect(again.page.getByTestId('visual-retired')).toBeVisible()
  await quit(again.app)
})
