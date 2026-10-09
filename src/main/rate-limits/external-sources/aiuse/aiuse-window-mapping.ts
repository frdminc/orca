import type { RateLimitBucket, RateLimitWindow } from '../../../../shared/rate-limit-types'
import type { ExternalProviderUsage, ExternalUsageProvider } from '../external-usage-source'
import type { AiuseAccount, AiuseWindow } from './aiuse-snapshot-schema'

// aiuse provider ids that have an Orca counterpart; everything else (zai,
// copilot, ...) is not a provider Orca reports usage for.
const AIUSE_PROVIDER_IDS: Readonly<Record<string, ExternalUsageProvider>> = {
  claude: 'claude',
  codex: 'codex',
  cursor: 'cursor',
  'opencode-go': 'opencode-go',
  gemini: 'gemini',
  antigravity: 'antigravity',
  grok: 'grok',
  kimi: 'kimi',
  minimax: 'minimax'
}

const SESSION_WINDOW_MINUTES = 300
const WEEKLY_WINDOW_MINUTES = 10_080
const MONTHLY_WINDOW_MINUTES = 43_200
// aiuse reports real calendar-month windows (44640 min on 31-day months), so
// anything 28 days or longer counts as the monthly slot.
const MONTHLY_SLOT_MIN_MINUTES = 40_000

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, value))
}

function inferWindowMinutes(window: AiuseWindow): number {
  if (window.window_minutes != null) {
    return window.window_minutes
  }
  const label = window.label.toLowerCase()
  if (label.includes('5-hour') || label.includes('5h')) {
    return SESSION_WINDOW_MINUTES
  }
  if (label.includes('weekly') || label.includes('7-day')) {
    return WEEKLY_WINDOW_MINUTES
  }
  if (label.includes('monthly') || label.includes('30-day')) {
    return MONTHLY_WINDOW_MINUTES
  }
  return 0
}

function toRateLimitWindow(window: AiuseWindow): RateLimitWindow {
  const resetsAt = window.resets_at ? Date.parse(window.resets_at) : null
  return {
    usedPercent: clampPercent(window.used_percent),
    windowMinutes: inferWindowMinutes(window),
    resetsAt: resetsAt !== null && Number.isFinite(resetsAt) ? resetsAt : null,
    resetDescription: window.reset_description ?? null
  }
}

function isFableWindow(window: AiuseWindow): boolean {
  return window.pool_family === 'fable' || window.label.includes('Fable')
}

function mapAccountWindows(account: AiuseAccount): ExternalProviderUsage {
  const usage: ExternalProviderUsage = {
    planType: account.plan ?? null,
    account: account.account ?? null
  }
  const buckets: RateLimitBucket[] = []
  for (const window of account.windows) {
    const mapped = toRateLimitWindow(window)
    if (isFableWindow(window)) {
      if (!usage.fableWeekly) {
        usage.fableWeekly = mapped
        continue
      }
    } else if (mapped.windowMinutes === SESSION_WINDOW_MINUTES && !usage.session) {
      usage.session = mapped
      continue
    } else if (mapped.windowMinutes === WEEKLY_WINDOW_MINUTES && !usage.weekly) {
      usage.weekly = mapped
      continue
    } else if (mapped.windowMinutes >= MONTHLY_SLOT_MIN_MINUTES && !usage.monthly) {
      usage.monthly = mapped
      continue
    }
    buckets.push({ name: window.label, ...mapped })
  }
  if (buckets.length > 0) {
    usage.buckets = buckets
  }
  return usage
}

/**
 * Map aiuse accounts onto Orca providers. Windows fill the session / weekly /
 * fableWeekly / monthly slots first-come in file order; leftovers and windows
 * with no inferable slot become named buckets (Cursor's plan pools land there,
 * like they do for Orca's own Cursor fetcher). Accounts for providers the
 * operator disabled in aiuse are dropped entirely; when several accounts share
 * a provider, the first `usable_now` one wins, else the first.
 */
export function mapAiuseAccountsToProviders(
  accounts: readonly AiuseAccount[],
  disabledServices: Readonly<Record<string, string>>
): Partial<Record<ExternalUsageProvider, ExternalProviderUsage>> {
  const byProvider = new Map<ExternalUsageProvider, AiuseAccount[]>()
  for (const account of accounts) {
    const provider = AIUSE_PROVIDER_IDS[account.provider]
    if (!provider || account.provider in disabledServices) {
      continue
    }
    const group = byProvider.get(provider)
    if (group) {
      group.push(account)
    } else {
      byProvider.set(provider, [account])
    }
  }

  const providers: Partial<Record<ExternalUsageProvider, ExternalProviderUsage>> = {}
  for (const [provider, group] of byProvider) {
    const chosen = group.find((account) => account.usable_now) ?? group[0]
    if (chosen) {
      providers[provider] = mapAccountWindows(chosen)
    }
  }
  return providers
}
