// Simple Budget tables in the engine (docs/SIMPLE_SUITE_LINK.md). Main reads them over the link and sends them here;
// they go into the in-memory `budget` catalog only, never the cache file. Every name, type and value is checked again
// here with the rules Simple Budget's own dashboard engine loads by (simple-viz-to-budget-core/link): the engine
// trusts main, but a table name becomes SQL.

import type { DuckDBConnection } from '@duckdb/node-api'
import { STAGE, checkBudgetTable, finishSelect, stageRow, type BudgetTable as LinkTable } from 'simple-viz-to-budget-core/link'
import { ident } from './sql'

export type BudgetTable = LinkTable & { fingerprint: string }
export { checkBudgetTable }

/** Replaces one table: staged with an appender, then copied with its final types in one transaction. */
export async function loadBudgetTable(conn: DuckDBConnection, table: BudgetTable) {
  const t = checkBudgetTable(table)
  const stage = `__stage_${t.ref}`
  await conn.run(`CREATE OR REPLACE TABLE budget.main.${ident(stage)} (${t.columns.map((c) => `${ident(c.name)} ${STAGE[c.type]}`).join(', ')})`)
  try {
    const app = await conn.createAppender(stage, 'main', 'budget')
    try {
      for (const row of t.rows) {
        stageRow(t, row).forEach((v, i) => {
          const stage = STAGE[t.columns[i].type]
          if (v === null) app.appendNull()
          else if (stage === 'BIGINT') app.appendBigInt(BigInt(v as number))
          else if (stage === 'DOUBLE') app.appendDouble(v as number)
          else if (stage === 'BOOLEAN') app.appendBoolean(v as boolean)
          else app.appendVarchar(v as string)
        })
        app.endRow()
      }
      app.flushSync()
    } finally {
      app.closeSync()
    }
    await conn.run('BEGIN TRANSACTION')
    try {
      await conn.run(`CREATE OR REPLACE TABLE budget.main.${ident(t.ref)} AS ${finishSelect(t, `budget.main.${ident(stage)}`)}`)
      await conn.run('COMMIT')
    } catch (e) {
      await conn.run('ROLLBACK').catch(() => {})
      throw e
    }
  } finally {
    await conn.run(`DROP TABLE IF EXISTS budget.main.${ident(stage)}`).catch(() => {})
  }
}
