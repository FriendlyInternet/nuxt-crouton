/**
 * Loads the staged Loop Station data (public/data/history.jsonl, first-reviews.json,
 * run-tokens.json and accountability.json) and shapes it for rendering. ALL real computation already happened in the scripts —
 * this only parses JSONL and derives view-model conveniences (the skill-size list).
 * The app never recomputes tokens or redundancy. Usage is not loaded (#5480): it isn't
 * counted for chats or for skills read with the shell, so the page shows size only.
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

/** One full week of first build reviews (#5559), staged by prepare-data.mjs. */
export interface WeeklyFirstReview { week: string; from: string; reviewed: number; approved: number }

/** One full week of tokens per run (#5667, #5668), written by scripts/run-tokens.mjs, staged by prepare-data.mjs. */
export interface RunTokensStage { stage: string; runs: number; withTokens: number; median: number | null }
export interface RunTokensWeek {
  week: string
  from: string
  runs: number
  withTokens: number
  tokens: { input: number; output: number; cache_read: number; cache_write: number }
  stages: RunTokensStage[]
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
  latest: null as HistoryRecord | null,
  skillSizes: [] as { name: string; tokens: number }[],
  firstReviews: [] as WeeklyFirstReview[],
  runTokens: [] as RunTokensWeek[],
  accountability: EMPTY_ACCOUNTABILITY
}

export function useLoopData() {
  // Client-only: the data lives in public/ and is served by the browser at /data/*.
  // Fetching during SSR routes through the app (no static match), so we skip the
  // server pass and load in the browser, where the static files resolve cleanly.
  return useAsyncData('loop-station-data', async () => {
    const [historyText, firstReviews, runTokens, accountability] = await Promise.all([
      $fetch<string>('/data/history.jsonl', { parseResponse: (t) => t }).catch(() => ''),
      $fetch<WeeklyFirstReview[]>('/data/first-reviews.json').catch(() => [] as WeeklyFirstReview[]),
      $fetch<RunTokensWeek[]>('/data/run-tokens.json').catch(() => [] as RunTokensWeek[]),
      $fetch<Accountability>('/data/accountability.json').catch(() => EMPTY_ACCOUNTABILITY)
    ])

    const history = parseJsonl(historyText) as HistoryRecord[]
    const latest = history[history.length - 1] || null

    // Skill sizes from the newest inventory record, biggest first.
    const skillSizes = !latest
      ? []
      : latest.artifacts
          .filter((a) => a.kind === 'skill')
          .map((a) => ({
            name: a.name || a.path.split('/').slice(-2, -1)[0] || a.path,
            tokens: a.tokens
          }))
          .sort((a, b) => b.tokens - a.tokens)

    return {
      history,
      latest,
      skillSizes,
      firstReviews: Array.isArray(firstReviews) ? firstReviews : [],
      runTokens: Array.isArray(runTokens) ? runTokens : [],
      accountability: accountability ?? EMPTY_ACCOUNTABILITY
    }
  }, { server: false, default: () => EMPTY })
}
