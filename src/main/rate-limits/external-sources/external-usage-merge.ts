import type { ProviderRateLimits } from '../../../shared/rate-limit-types'
import type {
  ExternalProviderUsage,
  ExternalUsageProvider,
  ExternalUsageSourceId
} from './external-usage-source'

export type ExternalUsageMergeMeta = {
  sourceId: ExternalUsageSourceId
  /** Unix ms when the source collected the figures. */
  collectedAt: number
  provider: ExternalUsageProvider
  /** Unix ms when Orca applied the figures; becomes updatedAt of a snapshot built from them. */
  readAt: number
}

type WindowKey = 'session' | 'weekly' | 'fableWeekly' | 'monthly'
const WINDOW_KEYS: readonly WindowKey[] = ['session', 'weekly', 'fableWeekly', 'monthly']

function hasAnyWindow(usage: Partial<Pick<ProviderRateLimits, WindowKey | 'buckets'>>): boolean {
  return (
    WINDOW_KEYS.some((key) => Boolean(usage[key])) ||
    Boolean(usage.buckets && usage.buckets.length > 0)
  )
}

function buildFromExternal(
  own: ProviderRateLimits | null,
  external: ExternalProviderUsage,
  meta: ExternalUsageMergeMeta
): ProviderRateLimits {
  const retryAtMs = own?.usageMetadata?.retryAtMs
  return {
    provider: meta.provider,
    session: external.session ?? null,
    weekly: external.weekly ?? null,
    ...(external.fableWeekly ? { fableWeekly: external.fableWeekly } : {}),
    ...(external.monthly ? { monthly: external.monthly } : {}),
    ...(external.buckets && external.buckets.length > 0 ? { buckets: external.buckets } : {}),
    planType: external.planType ?? null,
    // Why: the source's own cache can be minutes old; dating the snapshot by it would make every window activation look stale and refetch every provider.
    updatedAt: meta.readAt,
    error: null,
    status: 'ok',
    usageMetadata: {
      source: 'cli',
      externalSource: meta.sourceId,
      externalCollectedAt: meta.collectedAt,
      // Why: Orca's own endpoint may still be inside a Retry-After window; the poll gate must keep honouring it.
      ...(retryAtMs ? { retryAtMs } : {})
    }
  }
}

/**
 * Merges one external source's figures into the snapshot Orca's own fetcher produced.
 * Orca's figures always win; the external source only fills what Orca left empty, or
 * stands in entirely when Orca has nothing to show for the provider.
 */
export function mergeExternalProviderUsage(
  own: ProviderRateLimits | null,
  external: ExternalProviderUsage | undefined,
  meta: ExternalUsageMergeMeta
): ProviderRateLimits | null {
  if (!external) {
    return own
  }
  if (own?.status === 'fetching') {
    return own
  }
  const ownHasNothing = !own || own.status !== 'ok' || !hasAnyWindow(own)
  if (ownHasNothing) {
    // Why: a plan name alone is not usage; publishing it as 'ok' would hide Orca's own error copy.
    return hasAnyWindow(external) ? buildFromExternal(own, external, meta) : own
  }

  const merged: ProviderRateLimits = { ...own }
  let filled = false
  for (const key of WINDOW_KEYS) {
    const value = external[key]
    if (!merged[key] && value) {
      merged[key] = value
      filled = true
    }
  }
  if ((!merged.buckets || merged.buckets.length === 0) && external.buckets?.length) {
    merged.buckets = external.buckets
    filled = true
  }
  if (merged.planType == null && external.planType != null) {
    merged.planType = external.planType
    filled = true
  }
  if (!filled) {
    return own
  }
  merged.usageMetadata = {
    ...own.usageMetadata,
    externalSource: meta.sourceId,
    externalCollectedAt: meta.collectedAt
  }
  return merged
}
