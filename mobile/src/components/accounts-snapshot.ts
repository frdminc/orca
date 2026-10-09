import { z } from 'zod'
import { openEnum, salvagedOptional } from '../../../src/shared/zod-salvage'

const TimestampSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
const AccountIdSchema = z.string().min(1)

const RateLimitWindowSchema = z
  .object({
    usedPercent: z.number().finite().min(0).max(100),
    windowMinutes: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    resetsAt: TimestampSchema.nullable(),
    resetDescription: z.string().nullable()
  })
  .passthrough()

const RateLimitResetCreditSchema = z
  .object({
    status: z.string().min(1),
    expiresAt: TimestampSchema.nullable(),
    grantedAt: TimestampSchema.nullable()
  })
  .passthrough()

const RateLimitResetCreditsSchema = z
  .object({
    availableCount: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    totalEarnedCount: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
    nextExpiresAt: TimestampSchema.nullable().optional(),
    credits: z.array(RateLimitResetCreditSchema).optional()
  })
  .passthrough()

export const RATE_LIMIT_PROVIDER_IDS = [
  'claude',
  'codex',
  'gemini',
  'opencode-go',
  'kimi',
  'minimax',
  'grok',
  'antigravity',
  'cursor'
] as const

export type RateLimitProviderId = (typeof RATE_LIMIT_PROVIDER_IDS)[number]

const UsageMetadataSchema = z
  .object({
    /** External tool that supplied the figures, e.g. 'aiuse'. */
    externalSource: salvagedOptional('externalSource', z.string().min(1)).optional()
  })
  .passthrough()

export const ProviderRateLimitsSchema = z
  .object({
    // Why: an id a newer host adds degrades to undefined, which only providerSlot rejects.
    provider: openEnum(RATE_LIMIT_PROVIDER_IDS, undefined),
    session: RateLimitWindowSchema.nullable(),
    weekly: RateLimitWindowSchema.nullable(),
    fableWeekly: RateLimitWindowSchema.nullable().optional(),
    monthly: RateLimitWindowSchema.nullable().optional(),
    buckets: z
      .array(RateLimitWindowSchema.extend({ name: z.string().min(1) }).passthrough())
      .optional(),
    rateLimitResetCredits: RateLimitResetCreditsSchema.nullable().optional(),
    // Decorative: a malformed value is dropped rather than failing the snapshot.
    // `.optional()` again so the inferred key is optional, not just possibly undefined.
    planType: salvagedOptional('planType', z.string().nullable()).optional(),
    usageMetadata: salvagedOptional('usageMetadata', UsageMetadataSchema).optional(),
    updatedAt: TimestampSchema,
    error: z.string().nullable(),
    status: z.enum(['idle', 'fetching', 'ok', 'error', 'unavailable'])
  })
  .passthrough()

export type ProviderRateLimits = z.infer<typeof ProviderRateLimitsSchema> & {
  provider: RateLimitProviderId
}

/** One provider's limits in the slot named for it; a different or unknown id fails the slot. */
function providerSlot(provider: RateLimitProviderId) {
  return ProviderRateLimitsSchema.transform((limits, context): ProviderRateLimits => {
    if (limits.provider !== provider) {
      context.addIssue({
        code: 'custom',
        message: `Rate limits in the ${provider} slot use the wrong provider identity`,
        input: limits.provider
      })
      return z.NEVER
    }
    return { ...limits, provider }
  })
}

function extraProviderSlot(provider: RateLimitProviderId) {
  return salvagedOptional(provider, providerSlot(provider).nullable()).optional()
}

function inactiveAccountUsageSchema(provider: 'claude' | 'codex') {
  return z
    .object({
      accountId: AccountIdSchema,
      rateLimits: providerSlot(provider).nullable(),
      updatedAt: TimestampSchema,
      isFetching: z.boolean()
    })
    .passthrough()
}

const RuntimeSelectionSchema = z
  .object({
    host: AccountIdSchema.nullable(),
    wsl: z.record(z.string().min(1), AccountIdSchema.nullable())
  })
  .passthrough()

export const RateLimitRuntimeTargetSchema = z
  .object({
    runtime: z.enum(['host', 'wsl']),
    wslDistro: z.string().min(1).nullable()
  })
  .passthrough()
  .superRefine((target, context) => {
    if (target.runtime === 'host' && target.wslDistro !== null) {
      context.addIssue({
        code: 'custom',
        message: 'Host rate-limit targets cannot name a WSL distro',
        path: ['wslDistro']
      })
    }
    if (
      target.runtime === 'wsl' &&
      target.wslDistro !== null &&
      target.wslDistro.trim() !== target.wslDistro
    ) {
      context.addIssue({
        code: 'custom',
        message: 'WSL rate-limit targets require an exact distro',
        path: ['wslDistro']
      })
    }
  })

const HostRateLimitRuntimeTarget = {
  runtime: 'host' as const,
  wslDistro: null
}

const ClaudeAccountSummarySchema = z
  .object({
    id: AccountIdSchema,
    email: z.string().min(1),
    managedAuthRuntime: z.enum(['host', 'wsl']).optional(),
    wslDistro: z.string().nullable().optional(),
    authMethod: z.enum(['subscription-oauth', 'unknown']).optional(),
    organizationUuid: z.string().nullable().optional(),
    organizationName: z.string().nullable().optional(),
    createdAt: TimestampSchema.optional(),
    updatedAt: TimestampSchema.optional(),
    lastAuthenticatedAt: TimestampSchema.optional()
  })
  .passthrough()

const CodexAccountSummarySchema = z
  .object({
    id: AccountIdSchema,
    email: z.string().min(1),
    managedHomeRuntime: z.enum(['host', 'wsl']).optional(),
    wslDistro: z.string().nullable().optional(),
    providerAccountId: z.string().nullable().optional(),
    workspaceLabel: z.string().nullable().optional(),
    workspaceAccountId: z.string().nullable().optional(),
    createdAt: TimestampSchema.optional(),
    updatedAt: TimestampSchema,
    lastAuthenticatedAt: TimestampSchema.optional()
  })
  .passthrough()
  .superRefine((account, context) => {
    const runtime = account.managedHomeRuntime ?? 'host'
    if (runtime === 'host' && account.wslDistro != null) {
      context.addIssue({
        code: 'custom',
        message: 'Host Codex accounts cannot name a WSL distro',
        path: ['wslDistro']
      })
    }
    if (
      runtime === 'wsl' &&
      account.wslDistro != null &&
      account.wslDistro.trim() !== account.wslDistro
    ) {
      context.addIssue({
        code: 'custom',
        message: 'WSL Codex accounts require an exact distro',
        path: ['wslDistro']
      })
    }
  })

export const AccountsSnapshotSchema = z
  .object({
    claude: z
      .object({
        accounts: z.array(ClaudeAccountSummarySchema),
        activeAccountId: AccountIdSchema.nullable(),
        activeAccountIdsByRuntime: RuntimeSelectionSchema.optional()
      })
      .passthrough(),
    codex: z
      .object({
        accounts: z.array(CodexAccountSummarySchema),
        activeAccountId: AccountIdSchema.nullable(),
        activeAccountIdsByRuntime: RuntimeSelectionSchema.optional()
      })
      .passthrough(),
    rateLimits: z
      .object({
        claude: providerSlot('claude').nullable(),
        codex: providerSlot('codex').nullable(),
        // Why: protocol-compatible hosts from before runtime targeting omit
        // these fields; their account selection semantics were host-only.
        claudeTarget: RateLimitRuntimeTargetSchema.default(HostRateLimitRuntimeTarget),
        codexTarget: RateLimitRuntimeTargetSchema.default(HostRateLimitRuntimeTarget),
        inactiveClaudeAccounts: z.array(inactiveAccountUsageSchema('claude')),
        inactiveCodexAccounts: z.array(inactiveAccountUsageSchema('codex')),
        // Why: older hosts omit these slots, and none gates an action, so a slot that
        // fails to decode is dropped instead of refusing the Claude/Codex data beside it.
        gemini: extraProviderSlot('gemini'),
        opencodeGo: extraProviderSlot('opencode-go'),
        kimi: extraProviderSlot('kimi'),
        antigravity: extraProviderSlot('antigravity'),
        minimax: extraProviderSlot('minimax'),
        grok: extraProviderSlot('grok'),
        cursor: extraProviderSlot('cursor')
      })
      .passthrough()
  })
  .passthrough()

export type RateLimitWindow = z.infer<typeof RateLimitWindowSchema>
export type InactiveAccountUsage = z.infer<ReturnType<typeof inactiveAccountUsageSchema>>
export type RateLimitRuntimeTarget = z.infer<typeof RateLimitRuntimeTargetSchema>
export type ClaudeAccountSummary = z.infer<typeof ClaudeAccountSummarySchema>
export type CodexAccountSummary = z.infer<typeof CodexAccountSummarySchema>
export type AccountsSnapshot = z.infer<typeof AccountsSnapshotSchema>

export function decodeAccountsSnapshot(value: unknown): AccountsSnapshot {
  const result = AccountsSnapshotSchema.safeParse(value)
  if (!result.success) {
    throw new Error('Invalid accounts snapshot from host')
  }
  return result.data
}
