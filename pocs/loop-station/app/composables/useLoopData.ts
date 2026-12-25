/**
 * Loads the staged Loop Station data (public/data/epic-blocks.json, history.jsonl and
 * accountability.json) for rendering. ALL counting already happened in the scripts —
 * this only parses the files. What the numbers mean is decided in utils/questions.ts (#5683).
 */

export interface HistoryRecord {
  schema?: number
  generatedAt: string
  commit: string | null
  pr: number | null
  tokenizer: string
  totals: { tokens: number; alwaysOnTokens: number; artifactCount: number; byKind: Record<string, number> }
  scorecard: {
    overall: 'green' | 'amber' | 'red'
    length: { score: string; alwaysOnTokens: number; oversized: { path: string; tokens: number; band: string }[] }
    redundancy: { score: string; pct: number }
    driftRisk: { score: string; pairs: number; examples: { a: string; b: string; containment: number }[] }
  }
  redundancy: { pct: number; topPairs: { a: string; b: string; containment: number }[] }
  coldWrites: { workflow: string; total: number; promptTokens: number; alwaysOnTokens: number }[]
  artifacts: { path: string; kind: string; name?: string; tokens: number; bytes: number; lines: number }[]
}

/** One kind of run in a period (#5682); `median` is null when no run of that kind saved tokens. */
export interface EpicStage { stage: string; runs: number; withTokens: number; median: number | null }

/** One period of 10 finished epics, as saved by scripts/epic-blocks.mjs (#5682). */
export interface EpicPeriod {
  n: number
  from: string
  to: string
  epics: number[]
  reviewed: number
  approved: number
  failed: Record<string, number>
  runs: number
  repair: number
  repairBy: Record<string, number>
  sentBack: number
  tickets: { count: number; median: number | null }
  stages: EpicStage[]
  tokens: unknown
}

/** One reviewer row of "what the reviewers caught" (#1570, #5572), staged by prepare-data.mjs. */
export interface GateScore { agent: string; net: number; catches: number; falsePositives: number }
/** The separate low-weight quality lane (e.g. /simplify) — never dilutes the defect board. */
export interface QualityGateScore { agent: string; net: number; fixes: number }
export interface Accountability { gates: GateScore[]; qualityGates: QualityGateScore[]; generatedAt?: string }

function parseJsonl(text: string): any[] {
  if (!text) return []
  const out: any[] = []
  for (const line of text.split('\n')) {
    const t = line.trim()
    if (!t) continue
    try {
      out.push(JSON.parse(t))
    } catch {
      /* tolerate a stray line */
    }
  }
  return out
}

const EMPTY_ACCOUNTABILITY: Accountability = { gates: [], qualityGates: [] }
const EMPTY = {
  history: [] as HistoryRecord[],
  periods: [] as EpicPeriod[],
  accountability: EMPTY_ACCOUNTABILITY
}

export function useLoopData() {
  // Client-only: the data lives in public/ and is served by the browser at /data/*.
  // Fetching during SSR routes through the app (no static match), so we skip the
  // server pass and load in the browser, where the static files resolve cleanly.
  return useAsyncData('loop-station-data', async () => {
    const [historyText, epicBlocks, accountability] = await Promise.all([
      $fetch<string>('/data/history.jsonl', { parseResponse: (t) => t }).catch(() => ''),
      $fetch<{ periods: EpicPeriod[] }>('/data/epic-blocks.json').catch(() => ({ periods: [] as EpicPeriod[] })),
      $fetch<Accountability>('/data/accountability.json').catch(() => EMPTY_ACCOUNTABILITY)
    ])

    return {
      history: parseJsonl(historyText) as HistoryRecord[],
      periods: Array.isArray(epicBlocks?.periods) ? epicBlocks.periods : [],
      accountability: accountability ?? EMPTY_ACCOUNTABILITY
    }
  }, { server: false, default: () => EMPTY })
}
