import { z } from 'zod'

// aiuse's documented cached-read contract (docs/json-contract.md): a snapshot
// cache file whose top-level `complete` must be true before anything reads it.
// Schema 1.1 nests the payload under `.snapshot`; older files carry the same
// fields flat at the top level, so both shapes parse and `.snapshot` wins.

const isoTimestampSchema = z.string().refine((value) => Number.isFinite(Date.parse(value)), {
  message: 'collected_at must be an ISO 8601 timestamp'
})

const aiuseWindowSchema = z
  .object({
    label: z.string(),
    used_percent: z.number(),
    remaining_percent: z.number().nullish(),
    // Tolerated unvalidated: one malformed date maps to resetsAt null, not a
    // lost snapshot (collected_at above stays strict — freshness needs it).
    resets_at: z.string().nullish(),
    window_minutes: z.number().nullish(),
    reset_description: z.string().nullish(),
    // Contract says 'ok' | 'tight' | 'exhausted' | 'unknown', but Orca never
    // reads it, so a new aiuse value must not void the whole snapshot.
    state: z.string().nullish(),
    pool_family: z.string().nullish(),
    quota_scope: z.enum(['shared', 'model_sublimit']).nullish()
  })
  .passthrough()

const aiuseAccountSchema = z
  .object({
    provider: z.string(),
    account: z.string().nullish(),
    plan: z.string().nullish(),
    usable_now: z.boolean(),
    windows: z.array(aiuseWindowSchema)
  })
  .passthrough()

const aiusePayloadSchema = z
  .object({
    collected_at: isoTimestampSchema.nullish(),
    accounts: z.array(aiuseAccountSchema).nullish()
  })
  .passthrough()

const aiuseFileSchema = z
  .object({
    // Readers must treat an incomplete write as absent.
    complete: z.literal(true),
    disabled_services: z.record(z.string(), z.string()).nullish(),
    collected_at: isoTimestampSchema.nullish(),
    accounts: z.array(aiuseAccountSchema).nullish(),
    snapshot: aiusePayloadSchema.nullish()
  })
  .passthrough()

export type AiuseWindow = z.infer<typeof aiuseWindowSchema>
export type AiuseAccount = z.infer<typeof aiuseAccountSchema>

export type AiuseSnapshot = {
  /** ISO 8601 timestamp aiuse collected the accounts. */
  collectedAt: string
  accounts: AiuseAccount[]
  /** aiuse provider ids the operator switched off, id -> reason. */
  disabledServices: Record<string, string>
}

/**
 * Parse aiuse's `latest.json` cache file. Null for invalid JSON, an incomplete
 * write (`complete` not true), or a shape aiuse's contract does not describe —
 * callers treat null exactly like a missing file.
 */
export function parseAiuseSnapshot(text: string): AiuseSnapshot | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  const parsed = aiuseFileSchema.safeParse(value)
  if (!parsed.success) {
    return null
  }
  const collectedAt = parsed.data.snapshot?.collected_at ?? parsed.data.collected_at
  if (!collectedAt) {
    return null
  }
  return {
    collectedAt,
    accounts: parsed.data.snapshot?.accounts ?? parsed.data.accounts ?? [],
    disabledServices: parsed.data.disabled_services ?? {}
  }
}
