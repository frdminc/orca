import { describe, expect, it } from 'vitest'

import {
  getActiveProviderRateLimits,
  getAdditionalUsageProviders,
  getDetailedUsageWindows,
  getExternalSourceCaption,
  getHomeUsageProviders,
  getInactiveProviderUsage,
  getProviderDisplayName,
  getProviderId,
  getUsageBarState,
  getWindowResetLabel,
  hasActiveProviderUsage,
  hasAnyRenderableUsage,
  hasRenderableUsage,
  isUsageProviderShown,
  USAGE_PROVIDER_ORDER,
  type AccountsSnapshot,
  type InactiveAccountUsage,
  type ProviderKey,
  type ProviderRateLimits,
  type RateLimitWindow
} from './account-usage-state'

function makeLimits(overrides: Partial<ProviderRateLimits> = {}): ProviderRateLimits {
  return {
    provider: 'claude',
    session: null,
    weekly: null,
    monthly: null,
    updatedAt: 0,
    error: null,
    status: 'idle',
    ...overrides
  }
}

function makeSnapshot(
  overrides: {
    claudeLimits?: ProviderRateLimits | null
    codexLimits?: ProviderRateLimits | null
    claudeAccounts?: AccountsSnapshot['claude']['accounts']
    codexAccounts?: AccountsSnapshot['codex']['accounts']
    inactiveClaudeAccounts?: InactiveAccountUsage[]
    inactiveCodexAccounts?: InactiveAccountUsage[]
    extraLimits?: Partial<Record<ProviderKey, ProviderRateLimits | null>>
  } = {}
): AccountsSnapshot {
  return {
    claude: {
      accounts: overrides.claudeAccounts ?? [],
      activeAccountId: null,
      activeAccountIdsByRuntime: { host: null, wsl: {} }
    },
    codex: {
      accounts: overrides.codexAccounts ?? [],
      activeAccountId: null,
      activeAccountIdsByRuntime: { host: null, wsl: {} }
    },
    rateLimits: {
      claude: overrides.claudeLimits ?? null,
      codex: overrides.codexLimits ?? null,
      claudeTarget: { runtime: 'host', wslDistro: null },
      codexTarget: { runtime: 'host', wslDistro: null },
      inactiveClaudeAccounts: overrides.inactiveClaudeAccounts ?? [],
      inactiveCodexAccounts: overrides.inactiveCodexAccounts ?? [],
      ...overrides.extraLimits
    }
  }
}

function makeWindow(usedPercent: number, resetsAt: number | null = null): RateLimitWindow {
  return { usedPercent, windowMinutes: 300, resetsAt, resetDescription: null }
}

describe('hasActiveProviderUsage', () => {
  it('is false when there are no rate limits at all', () => {
    expect(hasActiveProviderUsage(null)).toBe(false)
  })

  it('is true when a session window has data', () => {
    expect(
      hasActiveProviderUsage(
        makeLimits({
          status: 'ok',
          session: { usedPercent: 12, windowMinutes: 300, resetsAt: null, resetDescription: null }
        })
      )
    ).toBe(true)
  })

  it('is true when a successful fetch returned ok even with empty windows', () => {
    expect(hasActiveProviderUsage(makeLimits({ status: 'ok' }))).toBe(true)
  })

  it('is false for an unavailable/error provider with no window data (no creds)', () => {
    expect(hasActiveProviderUsage(makeLimits({ status: 'unavailable' }))).toBe(false)
    expect(hasActiveProviderUsage(makeLimits({ status: 'error', error: 'nope' }))).toBe(false)
  })
})

describe('hasRenderableUsage', () => {
  it('is true when the provider has at least one managed account', () => {
    const snapshot = makeSnapshot({
      claudeAccounts: [{ id: 'a', email: 'x@y.z' }]
    })
    expect(hasRenderableUsage(snapshot, 'claude')).toBe(true)
  })

  // The bug: system-default auth has zero managed accounts but real usage data,
  // and the home screen used to hide it entirely.
  it('is true with zero managed accounts when active rate-limit data exists (system default)', () => {
    const snapshot = makeSnapshot({
      codexLimits: makeLimits({
        provider: 'codex',
        status: 'ok',
        session: { usedPercent: 40, windowMinutes: 300, resetsAt: null, resetDescription: null }
      })
    })
    expect(hasRenderableUsage(snapshot, 'codex')).toBe(true)
  })

  it('is false with zero accounts and no usable rate-limit data', () => {
    const snapshot = makeSnapshot({
      claudeLimits: makeLimits({ status: 'unavailable' })
    })
    expect(hasRenderableUsage(snapshot, 'claude')).toBe(false)
    expect(hasRenderableUsage(makeSnapshot(), 'claude')).toBe(false)
  })
})

describe('getInactiveProviderUsage', () => {
  it('returns inactive usage using the runtime rateLimits payload shape', () => {
    const limits = makeLimits({
      status: 'ok',
      session: { usedPercent: 52, windowMinutes: 300, resetsAt: null, resetDescription: null }
    })
    const snapshot = makeSnapshot({
      inactiveClaudeAccounts: [
        { accountId: 'account-1', rateLimits: limits, updatedAt: 123, isFetching: false }
      ]
    })

    expect(getInactiveProviderUsage(snapshot, 'claude', 'account-1')?.rateLimits).toBe(limits)
  })
})

describe('getWindowResetLabel', () => {
  const now = 1_700_000_000_000
  const min = 60_000
  const hour = 60 * min
  const day = 24 * hour

  function makeWindow(resetsAt: number | null): ProviderRateLimits['session'] {
    return { usedPercent: 13, windowMinutes: 300, resetsAt, resetDescription: null }
  }

  it('is null when there are no limits or the window has no reset timestamp', () => {
    expect(getWindowResetLabel(null, 'session', now)).toBe(null)
    expect(getWindowResetLabel(makeLimits({ status: 'ok' }), 'session', now)).toBe(null)
    expect(
      getWindowResetLabel(makeLimits({ status: 'ok', session: makeWindow(null) }), 'session', now)
    ).toBe(null)
  })

  it('formats minutes, hours+minutes, and days+hours like the desktop tooltip', () => {
    expect(
      getWindowResetLabel(makeLimits({ session: makeWindow(now + 47 * min) }), 'session', now)
    ).toBe('Resets in 47m')
    expect(
      getWindowResetLabel(
        makeLimits({ session: makeWindow(now + 3 * hour + 54 * min) }),
        'session',
        now
      )
    ).toBe('Resets in 3h 54m')
    expect(
      getWindowResetLabel(
        makeLimits({ weekly: makeWindow(now + 6 * day + 7 * hour) }),
        'weekly',
        now
      )
    ).toBe('Resets in 6d 7h')
  })

  it('formats exact hours and exact days without a zero remainder', () => {
    expect(
      getWindowResetLabel(makeLimits({ session: makeWindow(now + 2 * hour) }), 'session', now)
    ).toBe('Resets in 2h')
    expect(
      getWindowResetLabel(makeLimits({ weekly: makeWindow(now + 7 * day) }), 'weekly', now)
    ).toBe('Resets in 7d')
  })

  it('reports "Resets now" for a reset timestamp in the past', () => {
    expect(
      getWindowResetLabel(makeLimits({ session: makeWindow(now - min) }), 'session', now)
    ).toBe('Resets now')
  })

  it('reads the requested window only', () => {
    const limits = makeLimits({ session: makeWindow(now + hour) })
    expect(getWindowResetLabel(limits, 'weekly', now)).toBe(null)
  })
})

describe('getUsageBarState', () => {
  it('keeps stale window data visible during a transient error', () => {
    const bar = getUsageBarState(
      makeLimits({
        status: 'error',
        error: 'temporarily unavailable',
        session: { usedPercent: 72, windowMinutes: 300, resetsAt: null, resetDescription: null }
      }),
      'session'
    )

    expect(bar).toEqual({ usedPercent: 72, unavailable: false, loading: false })
  })

  it('shows loading for a fetching provider without a window', () => {
    expect(getUsageBarState(makeLimits({ status: 'fetching' }), 'weekly')).toEqual({
      usedPercent: null,
      unavailable: false,
      loading: true
    })
  })
})

describe('provider catalogue', () => {
  it('lists every provider in the desktop status-bar order with its display name', () => {
    expect(USAGE_PROVIDER_ORDER.map(getProviderDisplayName)).toEqual([
      'Claude',
      'Codex',
      'Gemini',
      'Antigravity',
      'OpenCode Go',
      'Kimi',
      'MiniMax',
      'Grok',
      'Cursor'
    ])
    expect(getProviderId('opencodeGo')).toBe('opencode-go')
  })

  it('reads any provider slot and treats a slot an older host omitted as absent', () => {
    const cursor = makeLimits({ provider: 'cursor', status: 'ok' })
    const snapshot = makeSnapshot({ extraLimits: { cursor } })

    expect(getActiveProviderRateLimits(snapshot, 'cursor')).toBe(cursor)
    expect(getActiveProviderRateLimits(snapshot, 'gemini')).toBeNull()
  })
})

describe('isUsageProviderShown', () => {
  it('mirrors the desktop rule: hide unavailable and empty fetches, keep errors', () => {
    expect(isUsageProviderShown(null)).toBe(false)
    expect(isUsageProviderShown(makeLimits({ status: 'unavailable' }))).toBe(false)
    expect(isUsageProviderShown(makeLimits({ status: 'fetching' }))).toBe(false)
    expect(isUsageProviderShown(makeLimits({ status: 'ok' }))).toBe(true)
    expect(isUsageProviderShown(makeLimits({ status: 'error', error: 'timeout' }))).toBe(true)
    expect(isUsageProviderShown(makeLimits({ status: 'fetching', monthly: makeWindow(5) }))).toBe(
      true
    )
  })

  it('shows figures supplied by an external source even when Orca reports unavailable', () => {
    const limits = makeLimits({
      status: 'unavailable',
      monthly: makeWindow(12),
      usageMetadata: { externalSource: 'aiuse' }
    })
    expect(isUsageProviderShown(limits)).toBe(true)
    expect(isUsageProviderShown({ ...limits, monthly: null })).toBe(false)
  })
})

describe('provider lists', () => {
  const snapshot = makeSnapshot({
    claudeLimits: makeLimits({ status: 'ok', session: makeWindow(10) }),
    extraLimits: {
      cursor: makeLimits({ provider: 'cursor', status: 'ok', monthly: makeWindow(20) }),
      gemini: makeLimits({ provider: 'gemini', status: 'unavailable' }),
      opencodeGo: makeLimits({ provider: 'opencode-go', status: 'error', error: 'expired' }),
      grok: null
    }
  })

  it('adds the shown non-account providers in display order', () => {
    expect(getAdditionalUsageProviders(snapshot)).toEqual(['opencodeGo', 'cursor'])
  })

  it('keeps Home to exactly Claude and Codex when the preference is off', () => {
    expect(getHomeUsageProviders(snapshot, false)).toEqual(['claude'])
    expect(getHomeUsageProviders(snapshot, true)).toEqual(['claude', 'opencodeGo', 'cursor'])
  })

  it('counts a host whose only usage is a non-account provider only when all are shown', () => {
    const cursorOnly = makeSnapshot({
      extraLimits: { cursor: makeLimits({ provider: 'cursor', status: 'ok' }) }
    })
    expect(hasAnyRenderableUsage(cursorOnly, false)).toBe(false)
    expect(hasAnyRenderableUsage(cursorOnly, true)).toBe(true)
  })
})

describe('detailed usage windows', () => {
  it('lists Fable weekly, monthly and each bucket that the host reported', () => {
    const limits = makeLimits({
      fableWeekly: makeWindow(30, 47 * 60_000),
      monthly: makeWindow(40),
      buckets: [
        { ...makeWindow(50), name: 'Auto' },
        { ...makeWindow(60), name: 'API' }
      ]
    })

    expect(getDetailedUsageWindows(limits, 0)).toEqual([
      { key: 'fableWeekly', label: 'Fable weekly', usedPercent: 30, resetLabel: 'Resets in 47m' },
      { key: 'monthly', label: 'Monthly', usedPercent: 40, resetLabel: null },
      { key: 'bucket:0:Auto', label: 'Auto', usedPercent: 50, resetLabel: null },
      { key: 'bucket:1:API', label: 'API', usedPercent: 60, resetLabel: null }
    ])
    expect(getDetailedUsageWindows(limits, null)[0]?.resetLabel).toBeNull()
  })

  it('returns nothing for a provider with only the 5h/7d pair', () => {
    expect(getDetailedUsageWindows(makeLimits({ session: makeWindow(1) }), 0)).toEqual([])
    expect(getDetailedUsageWindows(null, 0)).toEqual([])
  })

  it('exposes Fable weekly and monthly through the bar-state selector', () => {
    const limits = makeLimits({ status: 'ok', monthly: makeWindow(70) })
    expect(getUsageBarState(limits, 'monthly')).toEqual({
      usedPercent: 70,
      unavailable: false,
      loading: false
    })
    expect(getUsageBarState(limits, 'fableWeekly').unavailable).toBe(true)
  })

  it('names the external source that supplied the figures', () => {
    expect(
      getExternalSourceCaption(makeLimits({ usageMetadata: { externalSource: 'aiuse' } }))
    ).toBe('via aiuse')
    expect(getExternalSourceCaption(makeLimits())).toBeNull()
  })
})
