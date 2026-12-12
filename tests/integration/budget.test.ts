// Simple Budget tables in the engine (docs/SIMPLE_SUITE_LINK.md): loaded from what main read over the link, exact
// money, dates as dates, replaced when Simple Budget changes, and never written to the cache file or a package.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { bootEngine, rows, tmp } from './helpers'
import type { Engine } from '../../src/engine/engine'
import type { ResolvedSource } from '../../src/shared/engine-protocol'

const source: ResolvedSource = { id: 'sb', kind: 'simple-budget', tables: [{ alias: 'transactions', ref: 'transactions' }, { alias: 'accts', ref: 'accounts' }], mode: 'live', timeoutSec: 30 }
const txnColumns = [
  { name: 'date', type: 'DATE' },
  { name: 'merchant', type: 'VARCHAR' },
  { name: 'spending', type: 'DECIMAL(18,2)' },
  { name: 'txn_id', type: 'BIGINT' },
  { name: 'counted', type: 'BOOLEAN' },
  { name: 'share', type: 'DOUBLE' }
]
// A merchant name that would be a secret in a cache file.
const MARK = 'Cafe-Zebra-7731'

describe('Simple Budget source', () => {
  let engine: Engine
  let cache: string
  beforeAll(async () => {
    cache = path.join(tmp(), 'cache')
    ;({ engine } = await bootEngine([source], [{ name: 'spend_by_merchant', sql: 'SELECT merchant, sum(spending) AS spent FROM transactions GROUP BY ALL' }], cache))
  })
  afterAll(() => engine?.close())

  it('has no tables until main loads them, and the refresh never reaches Simple Budget', async () => {
    expect(engine.describe().relations.find((r) => r.name === 'transactions')).toBeUndefined()
    // Never refreshed by the engine itself: it waits for main.
    expect(engine.statuses().find((s) => s.id === 'sb')).toMatchObject({ state: 'stale', refreshedAt: null })
  })

  it('loads cents as exact dollars and text dates as dates', async () => {
    await engine.budgetLoad('sb', [
      {
        ref: 'transactions',
        columns: txnColumns,
        rows: [
          ['2026-12-01', MARK, 1, 1, true, 0.5],
          ['2026-12-02', MARK, 2, 2, true, null],
          ['2026-12-03', 'Grocer', 999_999_999_99, 3, false, 0.1]
        ],
        fingerprint: 'a'
      },
      { ref: 'accounts', columns: [{ name: 'id', type: 'VARCHAR' }], rows: [['card']], fingerprint: 'b' }
    ])
    const types = Object.fromEntries(engine.describe().relations.find((r) => r.name === 'transactions')!.columns.map((c) => [c.name, c.type]))
    expect(types).toMatchObject({ date: 'DATE', spending: 'DECIMAL(18,2)', txn_id: 'BIGINT', counted: 'BOOLEAN' })
    // 0.01 + 0.02 is exactly 0.03: no floating point on money.
    expect(await rows(engine, "SELECT CAST(sum(spending) AS VARCHAR) AS s FROM transactions WHERE merchant <> 'Grocer'")).toEqual([{ s: '0.03' }])
    expect(await rows(engine, "SELECT CAST(spending AS VARCHAR) AS s FROM transactions WHERE merchant = 'Grocer'")).toEqual([{ s: '999999999.99' }])
    expect(await rows(engine, 'SELECT count(*)::INT AS n FROM accts')).toEqual([{ n: 1 }])
    expect(engine.statuses().find((s) => s.id === 'sb')).toMatchObject({ state: 'ok', rows: 4 })
    // Datasets over Simple Budget tables work like any other.
    expect((await rows(engine, 'SELECT spent::VARCHAR AS spent FROM spend_by_merchant ORDER BY merchant')).map((r) => r.spent)).toEqual(['0.03', '999999999.99'])
  })

  it('replaces a table when Simple Budget says it changed', async () => {
    await engine.budgetLoad('sb', [{ ref: 'transactions', columns: txnColumns, rows: [['2026-12-04', 'Grocer', 6_000, 4, true, null]], fingerprint: 'c' }])
    expect(await rows(engine, 'SELECT CAST(sum(spending) AS VARCHAR) AS s, count(*)::INT AS n FROM transactions')).toEqual([{ s: '60.00', n: 1 }])
  })

  it('leaves Simple Budget tables out of a portable copy', async () => {
    expect(await engine.packageTables([{ sourceId: 'sb', ref: 'transactions', alias: 'transactions' }])).toEqual({})
  })

  it('keeps Simple Budget data out of the cache file', async () => {
    await engine.close()
    for (const f of readdirSync(cache, { recursive: true }) as string[]) {
      const p = path.join(cache, f)
      try {
        expect(readFileSync(p).includes(MARK), p).toBe(false)
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EISDIR') throw e
      }
    }
  })
})

describe('Simple Budget input is checked', () => {
  let engine: Engine
  beforeAll(async () => ({ engine } = await bootEngine([source])))
  afterAll(() => engine?.close())

  it.each([
    ['a table name that is SQL', { ref: 'x; DROP TABLE y', columns: [{ name: 'a', type: 'BIGINT' }], rows: [], fingerprint: '' }],
    ['an unknown type', { ref: 'transactions', columns: [{ name: 'a', type: 'BLOB' }], rows: [], fingerprint: '' }],
    ['a column name that is SQL', { ref: 'transactions', columns: [{ name: 'a" BIGINT); --', type: 'BIGINT' }], rows: [], fingerprint: '' }],
    ['a row of the wrong width', { ref: 'transactions', columns: [{ name: 'a', type: 'BIGINT' }], rows: [[1, 2]], fingerprint: '' }],
    ['text where cents belong', { ref: 'transactions', columns: [{ name: 'a', type: 'DECIMAL(18,2)' }], rows: [['1.5']], fingerprint: '' }],
    ['fractional cents', { ref: 'transactions', columns: [{ name: 'a', type: 'DECIMAL(18,2)' }], rows: [[1.5]], fingerprint: '' }],
    ['a month where a date belongs', { ref: 'transactions', columns: [{ name: 'a', type: 'DATE' }], rows: [['2026-12']], fingerprint: '' }],
    ['an impossible date', { ref: 'transactions', columns: [{ name: 'a', type: 'DATE' }], rows: [['2026-02-30']], fingerprint: '' }],
    ['a number where a boolean belongs', { ref: 'transactions', columns: [{ name: 'a', type: 'BOOLEAN' }], rows: [[1]], fingerprint: '' }]
  ])('refuses %s', async (_what, table) => {
    await expect(engine.budgetLoad('sb', [table])).rejects.toThrow()
  })

  it('refuses a source the project doesn’t have', async () => {
    await expect(engine.budgetLoad('other', [])).rejects.toThrow()
  })
})
