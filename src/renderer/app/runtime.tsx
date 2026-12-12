// Simple Viz's side of the shared dashboard runtime (simple-viz-to-budget-core/react): the project's charts and what
// they use, the engine to query, and the app's services. Charts and dashboards everywhere in the window draw through it.

import { useMemo, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { RuntimeProvider, type Connector, type Freshness, type Host, type Runtime } from 'simple-viz-to-budget-core/react/context'
import type { Chart } from 'simple-viz-to-budget-core/types/charts'
import { useApp, get, toast } from '../state/store'
import * as P from '../state/project'
import * as E from '../state/engine'
import { timeAgo } from './RefreshStatus'

const connector: Connector = {
  query(sql, opts) {
    const { id, done } = E.runQuery(sql, { limit: opts.limit })
    return { done, cancel: () => void E.cancel(id) }
  }
}

/** Sources behind a chart (through datasets), for its tile's freshness badge. */
function useFreshness(chart: Chart | undefined): Freshness | null {
  const { relations, deps, sources } = useApp(useShallow((s) => ({ relations: s.relations, deps: s.deps, sources: s.sources })))
  return useMemo(() => {
    if (!chart) return null
    const seen = new Set<string>()
    const srcIds = new Set<string>()
    const walk = (name: string) => {
      const k = name.toLowerCase()
      if (seen.has(k)) return
      seen.add(k)
      const r = relations.find((x) => x.name.toLowerCase() === k)
      if (r?.source) srcIds.add(r.source)
      for (const d of deps[r?.name ?? name] ?? []) walk(d)
    }
    walk(chart.dataset)
    const st = [...srcIds].map((id) => sources[id]).filter(Boolean)
    if (!st.length) return null
    const bad = st.find((s) => s.state === 'error')
    const stale = st.some((s) => s.state === 'stale' || s.state === 'checking')
    return { error: bad?.error, stale, refreshedAt: Math.min(...st.map((s) => s.refreshedAt ?? 0)) }
  }, [chart, relations, deps, sources])
}

const services = {
  openUrl: (url: string) => void window.simpleViz.openExternal(url),
  notify: (m: string, kind: 'error' | 'info' | 'success' = 'info') => toast(m, kind),
  setParam: P.setParam,
  setSetValues: P.setSetValues,
  refresh: () => void P.refreshSources(undefined, true),
  mapTile: (z: number, x: number, y: number) => window.simpleViz.mapTile(z, x, y),
  useFreshness,
  timeAgo: (t: number) => timeAgo(t)
}

const EMPTY: never[] = []

/** The runtime for code outside React (dialogs computing values, publishing): the current project and relations. */
export function vizRuntime(): Pick<Runtime, 'workbook' | 'relations' | 'connector'> {
  const s = get()
  const p = s.project
  return { workbook: { charts: p?.charts ?? EMPTY, calcs: p?.calcs ?? EMPTY, params: p?.params ?? EMPTY, models: p?.models ?? EMPTY, maps: p?.maps ?? EMPTY }, relations: s.relations, connector }
}

export function VizRuntime({ children }: { children: ReactNode }) {
  const { charts, calcs, params, models, maps } = useApp(useShallow((s) => ({ charts: s.project?.charts ?? EMPTY, calcs: s.project?.calcs ?? EMPTY, params: s.project?.params ?? EMPTY, models: s.project?.models ?? EMPTY, maps: s.project?.maps ?? EMPTY })))
  const { relations, dataVersion, dark } = useApp(useShallow((s) => ({ relations: s.relations, dataVersion: s.dataVersion, dark: s.dark })))
  const { accent, chartPatterns, reduceMotion, mapTiles, mapTilesAttribution } = useApp(useShallow((s) => s.settings))
  const workbook = useMemo(() => ({ charts, calcs, params, models, maps }), [charts, calcs, params, models, maps])
  const host: Host = useMemo(() => ({ ...services, dark, look: { accent, patterns: chartPatterns, reduceMotion, mapTiles, mapTilesAttribution } }), [dark, accent, chartPatterns, reduceMotion, mapTiles, mapTilesAttribution])
  const value = useMemo(() => ({ workbook, relations, dataVersion, connector, host }), [workbook, relations, dataVersion, host])
  return <RuntimeProvider value={value}>{children}</RuntimeProvider>
}
