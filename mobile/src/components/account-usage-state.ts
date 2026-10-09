// Why: keep these shapes in lockstep with src/shared/types.ts and
// src/shared/rate-limit-types.ts. We don't import from desktop here because
// the mobile bundle must not pull in Electron-coupled type files.
//
// Pure state/selectors live here (no React Native imports) so they can be
// unit-tested directly; AccountUsage.tsx re-exports them alongside the
// UsageBar component.
import { formatResetCountdown } from '../../../src/shared/rate-limit-reset-format'
import type {
  AccountsSnapshot,
  InactiveAccountUsage,
  ProviderRateLimits,
  RateLimitProviderId,
  RateLimitWindow
} from './accounts-snapshot'

export {
  AccountsSnapshotSchema,
  decodeAccountsSnapshot,
  ProviderRateLimitsSchema,
  RateLimitRuntimeTargetSchema,
  type AccountsSnapshot,
  type ClaudeAccountSummary,
  type CodexAccountSummary,
  type InactiveAccountUsage,
  type ProviderRateLimits,
  type RateLimitProviderId,
  type RateLimitRuntimeTarget,
  type RateLimitWindow
} from './accounts-snapshot'

/** Keys of `AccountsSnapshot['rateLimits']` that hold one provider's limits. */
export type ProviderKey =
  | 'claude'
  | 'codex'
  | 'gemini'
  | 'antigravity'
  | 'opencodeGo'
  | 'kimi'
  | 'minimax'
  | 'grok'
  | 'cursor'

/** Providers with Orca-managed accounts, targets and inactive-account previews. */
export type AccountProviderKey = 'claude' | 'codex'

// Why: same order as the desktop status-bar usage roster.
export const USAGE_PROVIDER_ORDER: readonly ProviderKey[] = [
  'claude',
  'codex',
  'gemini',
  'antigravity',
  'opencodeGo',
  'kimi',
  'minimax',
  'grok',
  'cursor'
]

export const ACCOUNT_PROVIDER_KEYS: readonly AccountProviderKey[] = ['claude', 'codex']

const PROVIDER_DETAILS: Record<ProviderKey, { id: RateLimitProviderId; displayName: string }> = {
  claude: { id: 'claude', displayName: 'Claude' },
  codex: { id: 'codex', displayName: 'Codex' },
  gemini: { id: 'gemini', displayName: 'Gemini' },
  antigravity: { id: 'antigravity', displayName: 'Antigravity' },
  opencodeGo: { id: 'opencode-go', displayName: 'OpenCode Go' },
  kimi: { id: 'kimi', displayName: 'Kimi' },
  minimax: { id: 'minimax', displayName: 'MiniMax' },
  grok: { id: 'grok', displayName: 'Grok' },
  cursor: { id: 'cursor', displayName: 'Cursor' }
}

export function isAccountProviderKey(provider: ProviderKey): provider is AccountProviderKey {
  return provider === 'claude' || provider === 'codex'
}

export function getProviderDisplayName(provider: ProviderKey): string {
  return PROVIDER_DETAILS[provider].displayName
}

export function getProviderId(provider: ProviderKey): RateLimitProviderId {
  return PROVIDER_DETAILS[provider].id
}

export type UsageBarState = {
  usedPercent: number | null
  unavailable: boolean
  loading: boolean
}

export function getActiveProviderRateLimits(
  snapshot: AccountsSnapshot,
  provider: ProviderKey
): ProviderRateLimits | null {
  // Why: a cached snapshot from an older build or host has no slot for the newer providers.
  return snapshot.rateLimits[provider] ?? null
}

export function getInactiveProviderUsage(
  snapshot: AccountsSnapshot,
  provider: AccountProviderKey,
  accountId: string
): InactiveAccountUsage | null {
  const list =
    provider === 'claude'
      ? snapshot.rateLimits.inactiveClaudeAccounts
      : snapshot.rateLimits.inactiveCodexAccounts
  return list.find((u) => u.accountId === accountId) ?? null
}

// Why: rate limits are fetched for the active target even when no Orca-managed
// account exists (the default target is the agent's own system-default login).
// Treat a provider as having usage worth showing when a fetch succeeded or any
// window has data; an unavailable/error provider with no windows means the
// system-default login has no credentials for it, so there is nothing to show.
export function hasActiveProviderUsage(limits: ProviderRateLimits | null): boolean {
  if (!limits) {
    return false
  }
  if (
    limits.session != null ||
    limits.weekly != null ||
    limits.monthly != null ||
    (limits.buckets && limits.buckets.length > 0)
  ) {
    return true
  }
  return limits.status === 'ok'
}

// Why: transient errors keep the last successful window data, so availability
// is per window rather than per provider status.
export type UsageWindowKey = 'session' | 'weekly' | 'fableWeekly' | 'monthly'

export function getUsageBarState(
  limits: ProviderRateLimits | null,
  windowKey: UsageWindowKey,
  isFetchingOverride?: boolean
): UsageBarState {
  const window = limits?.[windowKey] ?? null
  const fetching =
    isFetchingOverride ?? (limits?.status === 'fetching' || limits?.status === 'idle')
  return {
    usedPercent: window?.usedPercent ?? null,
    unavailable: window == null && !fetching,
    loading: fetching && window == null
  }
}

/**
 * Reset countdown for one window, e.g. "Resets in 3h 54m" / "Resets now",
 * or null when the window has no reset timestamp (so the UI degrades to
 * today's bars-only layout).
 *
 * Why: shares formatResetCountdown with the desktop status-bar tooltip so the
 * copy stays identical across surfaces. `now` is a parameter so the function
 * stays pure and unit-testable.
 */
export function getWindowResetLabel(
  limits: ProviderRateLimits | null,
  windowKey: UsageWindowKey,
  now: number
): string | null {
  return getResetLabel(limits?.[windowKey] ?? null, now)
}

function getResetLabel(window: RateLimitWindow | null, now: number): string | null {
  const resetsAt = window?.resetsAt
  if (resetsAt == null) {
    return null
  }
  return formatResetCountdown(resetsAt - now)
}

/** One bar beyond the 5h/7d pair: Fable weekly, monthly, or a named bucket. */
export type DetailedUsageWindow = {
  key: string
  label: string
  usedPercent: number
  resetLabel: string | null
}

// Why: only windows the host actually reported become bars, so a provider
// without a monthly or bucket window shows no empty placeholder for it.
export function getDetailedUsageWindows(
  limits: ProviderRateLimits | null,
  now: number | null
): DetailedUsageWindow[] {
  if (!limits) {
    return []
  }
  const windows: DetailedUsageWindow[] = []
  const push = (key: string, label: string, window: RateLimitWindow | null | undefined) => {
    if (window) {
      windows.push({
        key,
        label,
        usedPercent: window.usedPercent,
        resetLabel: now == null ? null : getResetLabel(window, now)
      })
    }
  }
  push('fableWeekly', 'Fable weekly', limits.fableWeekly)
  push('monthly', 'Monthly', limits.monthly)
  for (const [index, bucket] of (limits.buckets ?? []).entries()) {
    push(`bucket:${index}:${bucket.name}`, bucket.name, bucket)
  }
  return windows
}

/** Caption naming the external tool that supplied the figures, e.g. "via aiuse". */
export function getExternalSourceCaption(limits: ProviderRateLimits | null): string | null {
  const source = limits?.usageMetadata?.externalSource
  return source ? `via ${source}` : null
}

// Why: the usage UI must render for the system-default login, not only for
// Orca-managed accounts. Show a provider when it has at least one managed
// account OR active rate-limit data for the system-default target.
export function hasRenderableUsage(snapshot: AccountsSnapshot, provider: ProviderKey): boolean {
  if (!isAccountProviderKey(provider)) {
    return isUsageProviderShown(getActiveProviderRateLimits(snapshot, provider))
  }
  const accounts = provider === 'claude' ? snapshot.claude.accounts : snapshot.codex.accounts
  if (accounts.length > 0) {
    return true
  }
  return hasActiveProviderUsage(getActiveProviderRateLimits(snapshot, provider))
}

function hasUsageFigures(limits: ProviderRateLimits): boolean {
  return Boolean(
    limits.session ||
    limits.weekly ||
    limits.fableWeekly ||
    limits.monthly ||
    (limits.buckets && limits.buckets.length > 0)
  )
}

// Why: mirrors desktop isProviderConfigured (status-bar-provider-visibility.ts):
// 'unavailable' means never set up, so hide it; 'error' stays visible because it is
// a configured provider failing transiently; figures from an external source always count.
export function isUsageProviderShown(limits: ProviderRateLimits | null): boolean {
  if (!limits) {
    return false
  }
  if (limits.usageMetadata?.externalSource && hasUsageFigures(limits)) {
    return true
  }
  if (limits.status === 'unavailable') {
    return false
  }
  return !(limits.status === 'fetching' && !hasUsageFigures(limits))
}

/** Providers beyond Claude/Codex that the Accounts screen adds when all are shown. */
export function getAdditionalUsageProviders(snapshot: AccountsSnapshot): ProviderKey[] {
  return USAGE_PROVIDER_ORDER.filter(
    (provider) =>
      !isAccountProviderKey(provider) &&
      isUsageProviderShown(getActiveProviderRateLimits(snapshot, provider))
  )
}

/** Providers the Home card lists; `showAll` off is exactly Claude and Codex. */
export function getHomeUsageProviders(snapshot: AccountsSnapshot, showAll: boolean): ProviderKey[] {
  const candidates = showAll ? USAGE_PROVIDER_ORDER : ACCOUNT_PROVIDER_KEYS
  return candidates.filter((provider) => hasRenderableUsage(snapshot, provider))
}

export function hasAnyRenderableUsage(snapshot: AccountsSnapshot, showAll: boolean): boolean {
  return getHomeUsageProviders(snapshot, showAll).length > 0
}
