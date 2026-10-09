import { describe, expect, it } from 'vitest'
import type { ProviderRateLimits, RateLimitWindow } from '../../../shared/rate-limit-types'
import { mergeExternalProviderUsage, type ExternalUsageMergeMeta } from './external-usage-merge'
import type { ExternalProviderUsage } from './external-usage-source'

function win(usedPercent: number, windowMinutes = 300): RateLimitWindow {
  return { usedPercent, windowMinutes, resetsAt: null, resetDescription: null }
}

const meta: ExternalUsageMergeMeta = {
  sourceId: 'aiuse',
  collectedAt: 1_000,
  provider: 'claude',
  readAt: 5_000
}

function own(overrides: Partial<ProviderRateLimits> = {}): ProviderRateLimits {
  return {
    provider: 'claude',
    session: win(10),
    weekly: win(20, 10080),
    updatedAt: 4_000,
    error: null,
    status: 'ok',
    usageMetadata: { source: 'oauth' },
    ...overrides
  }
}

const external: ExternalProviderUsage = {
  session: win(70),
  weekly: win(80, 10080),
  fableWeekly: win(90, 10080),
  planType: 'max'
}

describe('mergeExternalProviderUsage', () => {
  it('returns own unchanged when the source has nothing for the provider', () => {
    const value = own()
    expect(mergeExternalProviderUsage(value, undefined, meta)).toBe(value)
    expect(mergeExternalProviderUsage(null, undefined, meta)).toBeNull()
  })

  it('builds a snapshot from the source when Orca has none', () => {
    expect(mergeExternalProviderUsage(null, external, meta)).toEqual({
      provider: 'claude',
      session: win(70),
      weekly: win(80, 10080),
      fableWeekly: win(90, 10080),
      planType: 'max',
      updatedAt: 5_000,
      error: null,
      status: 'ok',
      usageMetadata: {
        source: 'cli',
        externalSource: 'aiuse',
        externalCollectedAt: 1_000
      }
    })
  })

  it.each(['unavailable', 'error', 'idle'] as const)(
    'replaces an own %s snapshot with the source figures',
    (status) => {
      const merged = mergeExternalProviderUsage(
        own({ status, session: null, weekly: null, error: 'nope' }),
        external,
        meta
      )
      expect(merged?.status).toBe('ok')
      expect(merged?.error).toBeNull()
      expect(merged?.session).toEqual(win(70))
      expect(merged?.usageMetadata?.externalSource).toBe('aiuse')
    }
  )

  it('keeps a Retry-After from an own error so the poll gate still honours it', () => {
    const merged = mergeExternalProviderUsage(
      own({
        status: 'error',
        usageMetadata: { failureKind: 'rate-limited', retryAtMs: 9_999 }
      }),
      external,
      meta
    )
    expect(merged?.status).toBe('ok')
    expect(merged?.usageMetadata?.retryAtMs).toBe(9_999)
  })

  it('replaces an own ok snapshot that carries no windows', () => {
    const merged = mergeExternalProviderUsage(
      own({ session: null, weekly: null, buckets: [] }),
      external,
      meta
    )
    expect(merged?.session).toEqual(win(70))
    expect(merged?.usageMetadata?.source).toBe('cli')
  })

  it('does not publish a windowless source entry over an own failure', () => {
    const failed = own({ status: 'unavailable', session: null, weekly: null })
    expect(mergeExternalProviderUsage(failed, { planType: 'pro' }, meta)).toBe(failed)
  })

  it('returns own while it is fetching', () => {
    const fetching = own({ status: 'fetching', session: null, weekly: null })
    expect(mergeExternalProviderUsage(fetching, external, meta)).toBe(fetching)
  })

  it('fills only the Fable window when Orca already has session and weekly', () => {
    const merged = mergeExternalProviderUsage(own(), { fableWeekly: win(90, 10080) }, meta)
    expect(merged).toMatchObject({
      session: win(10),
      weekly: win(20, 10080),
      fableWeekly: win(90, 10080),
      updatedAt: 4_000,
      usageMetadata: {
        source: 'oauth',
        externalSource: 'aiuse',
        externalCollectedAt: 1_000
      }
    })
  })

  it('never overwrites a window Orca produced', () => {
    const merged = mergeExternalProviderUsage(own({ planType: 'pro' }), external, meta)
    expect(merged?.session).toEqual(win(10))
    expect(merged?.weekly).toEqual(win(20, 10080))
    expect(merged?.planType).toBe('pro')
    expect(merged?.fableWeekly).toEqual(win(90, 10080))
  })

  it('fills monthly, buckets and plan type when Orca left them empty', () => {
    const buckets = [{ name: 'auto', ...win(5, 43200) }]
    const merged = mergeExternalProviderUsage(
      own({ buckets: [] }),
      { monthly: win(30, 43200), buckets, planType: 'team' },
      meta
    )
    expect(merged?.monthly).toEqual(win(30, 43200))
    expect(merged?.buckets).toEqual(buckets)
    expect(merged?.planType).toBe('team')
  })

  it('leaves own untouched (no externalSource) when there was nothing to fill', () => {
    const value = own({ fableWeekly: win(1), planType: 'max' })
    const merged = mergeExternalProviderUsage(value, external, meta)
    expect(merged).toBe(value)
    expect(merged?.usageMetadata?.externalSource).toBeUndefined()
  })
})
