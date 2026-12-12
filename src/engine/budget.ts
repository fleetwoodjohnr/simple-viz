// Simple Budget tables in the engine (docs/SIMPLE_SUITE_LINK.md). Main reads them over the link and sends them here;
// they go into the in-memory `budget` catalog only, never the cache file. Every name and type is checked again here:
// the engine trusts main, but a table name becomes SQL.

import type { DuckDBConnection } from '@duckdb/node-api'
import { ident } from './sql'

export interface BudgetTable {
  ref: string
  columns: { name: string; type: string }[]
  rows: unknown[][]
  fingerprint: string
}

/** What each column type is staged as: cents and dates arrive as integers and text. */
const STAGE: Record<string, string> = { VARCHAR: 'VARCHAR', DATE: 'VARCHAR', BIGINT: 'BIGINT', DOUBLE: 'DOUBLE', BOOLEAN: 'BOOLEAN', 'DECIMAL(18,2)': 'BIGINT' }
const TABLE = /^[a-z][a-z0-9_]{0,59}$/
const COLUMN = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/
const DATE = /^\d{4}-\d{2}-\d{2}$/

/** The final column: dates parsed, cents made exact dollars (no floating point). */
function finish(name: string, type: string): string {
  const c = ident(name)
  // CAST, not TRY_CAST: an impossible date fails the load instead of quietly dropping out of every chart.
  if (type === 'DATE') return `CAST(${c} AS DATE) AS ${c}`
  if (type === 'DECIMAL(18,2)') return `CAST(${c} * 0.01::DECIMAL(3,2) AS DECIMAL(18,2)) AS ${c}`
  return c
}

export function checkBudgetTable(t: BudgetTable) {
  if (!TABLE.test(t.ref)) throw new Error('Simple Budget sent an invalid table name.')
  if (!t.columns.length || t.columns.length > 200 || new Set(t.columns.map((c) => c.name)).size !== t.columns.length) throw new Error(`Simple Budget sent invalid columns for ${t.ref}.`)
  for (const c of t.columns) if (!COLUMN.test(c.name) || !(c.type in STAGE)) throw new Error(`Simple Budget sent an invalid column in ${t.ref}.`)
}

/** Replaces one table: staged with an appender, then copied with its final types in one transaction. */
export async function loadBudgetTable(conn: DuckDBConnection, t: BudgetTable) {
  checkBudgetTable(t)
  const stage = `__stage_${t.ref}`
  await conn.run(`CREATE OR REPLACE TABLE budget.main.${ident(stage)} (${t.columns.map((c) => `${ident(c.name)} ${STAGE[c.type]}`).join(', ')})`)
  try {
    const app = await conn.createAppender(stage, 'main', 'budget')
    try {
      for (const row of t.rows) {
        if (!Array.isArray(row) || row.length !== t.columns.length) throw new Error(`Simple Budget sent a row that doesn’t fit ${t.ref}.`)
        t.columns.forEach((c, i) => {
          const v = row[i]
          const stage = STAGE[c.type]
          if (v === null || v === undefined) app.appendNull()
          else if (stage === 'BIGINT' && Number.isSafeInteger(v)) app.appendBigInt(BigInt(v as number))
          else if (stage === 'DOUBLE' && typeof v === 'number' && Number.isFinite(v)) app.appendDouble(v)
          else if (stage === 'BOOLEAN' && typeof v === 'boolean') app.appendBoolean(v)
          else if (c.type === 'DATE' && typeof v === 'string' && DATE.test(v)) app.appendVarchar(v)
          else if (c.type === 'VARCHAR' && (typeof v === 'string' || typeof v === 'number')) app.appendVarchar(String(v))
          else throw new Error(`Simple Budget sent a value of the wrong type in ${t.ref}.${c.name}.`)
        })
        app.endRow()
      }
      app.flushSync()
    } finally {
      app.closeSync()
    }
    await conn.run('BEGIN TRANSACTION')
    try {
      await conn.run(`CREATE OR REPLACE TABLE budget.main.${ident(t.ref)} AS SELECT ${t.columns.map((c) => finish(c.name, c.type)).join(', ')} FROM budget.main.${ident(stage)}`)
      await conn.run('COMMIT')
    } catch (e) {
      await conn.run('ROLLBACK').catch(() => {})
      throw e
    }
  } finally {
    await conn.run(`DROP TABLE IF EXISTS budget.main.${ident(stage)}`).catch(() => {})
  }
}
