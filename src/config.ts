import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import Schema from '@deepseek-ai/schemastery'

export interface Config {
  /** Curated S/A knowledge file. B-tier traces never live here. */
  knowledgePath: string
  /** Kvasir JSONL files searched read-only. */
  tracePaths: string[]
  /** Upper bound for one trace search. */
  maxTraceRecords: number
  /** Component candidate cache (LCSC-first), source-attributed. */
  candidatePath: string
  /** Promoted B -> P -> A/Rejected entries. */
  promotionPath: string
  /** Minimum B-tier occurrences before a group becomes a P candidate. */
  minOccurrences: number
  /** Minimum distinct days the group must span before promotion. */
  minDistinctDays: number
}

const DEFAULT_KNOWLEDGE_PATH = fileURLToPath(new URL('../knowledge/seed.json', import.meta.url))
const DEFAULT_TRACE_PATH = join(
  process.env.DSH_HOME ?? '.hermod',
  'kvasir-traces.jsonl',
)
const DEFAULT_CANDIDATE_PATH = fileURLToPath(
  new URL('../knowledge/candidates.json', import.meta.url),
)
const DEFAULT_PROMOTION_PATH = join(
  process.env.DSH_HOME ?? '.hermod',
  'mimir-promotions.json',
)

export const Config: Schema<Config> = Schema.object({
  knowledgePath: Schema.string().default(DEFAULT_KNOWLEDGE_PATH),
  tracePaths: Schema.array(Schema.string()).default([DEFAULT_TRACE_PATH]),
  maxTraceRecords: Schema.number().default(200),
  candidatePath: Schema.string().default(DEFAULT_CANDIDATE_PATH),
  promotionPath: Schema.string().default(DEFAULT_PROMOTION_PATH),
  minOccurrences: Schema.number().default(3),
  minDistinctDays: Schema.number().default(1),
})
