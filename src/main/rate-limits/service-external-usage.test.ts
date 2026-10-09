import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RateLimitWindow } from '../../shared/rate-limit-types'
import { RateLimitService } from './service'
import { fetchClaudeRateLimits } from './claude-fetcher'
import { fetchCodexRateLimits } from './codex-fetcher'
import { fetchCursorRateLimits } from './cursor-fetcher'
import type { ExternalUsageSnapshot } from './external-sources/external-usage-source'
import {
  okProvider,
  resetRateLimitProviderMocks,
  unavailableProvider
} from './rate-limit-service-test-harness'

const fakeSource = vi.hoisted(() => ({
  id: 'aiuse' as const,
  displayName: 'aiuse',
  settingsKey: 'aiuseUsageSourceEnabled' as const,
  fetch: vi.fn<() => Promise<ExternalUsageSnapshot | null>>()
}))

vi.mock('./external-sources/external-usage-source-registry', () => ({
  EXTERNAL_USAGE_SOURCES: [fakeSource]
}))

vi.mock('./claude-fetcher', () => ({
  fetchClaudeRateLimits: vi.fn(),
  fetchManagedAccountUsage: vi.fn()
}))
vi.mock('./codex-fetcher', () => ({
  consumeCodexRateLimitResetCredit: vi.fn(),
  fetchCodexRateLimits: vi.fn()
}))
vi.mock('./gemini-usage-fetcher', () => ({ fetchGeminiRateLimits: vi.fn() }))
vi.mock('./kimi-fetcher', () => ({ fetchKimiRateLimits: vi.fn() }))
vi.mock('./opencode-go-usage-source-selection', () => ({
  fetchOpenCodeGoUsage: vi.fn()
}))
vi.mock('./minimax/minimax-fetcher', () => ({
  fetchMiniMaxRateLimits: vi.fn()
}))
vi.mock('./grok-fetcher', () => ({ fetchGrokRateLimits: vi.fn() }))
vi.mock('./grok-auth', () => ({
  readGrokAuthSession: vi.fn(() => ({ status: 'missing' }))
}))
vi.mock('./cursor-fetcher', () => ({ fetchCursorRateLimits: vi.fn() }))
vi.mock('./cursor-auth', () => ({ readCursorAuthSession: vi.fn() }))
vi.mock('../minimax/minimax-cookie-store', () => ({
  hasMiniMaxSessionCookie: vi.fn(() => false)
}))

function win(usedPercent: number, windowMinutes: number): RateLimitWindow {
  return { usedPercent, windowMinutes, resetsAt: null, resetDescription: null }
}

function snapshot(providers: ExternalUsageSnapshot['providers']): ExternalUsageSnapshot {
  return { sourceId: 'aiuse', collectedAt: Date.now() - 60_000, providers }
}

function serviceWithSource(enabled: { value: boolean }): RateLimitService {
  const service = new RateLimitService()
  service.setEnabledExternalSourcesResolver(() => (enabled.value ? ['aiuse'] : []))
  return service
}

describe('RateLimitService external usage sources', () => {
  beforeEach(() => {
    resetRateLimitProviderMocks()
    vi.mocked(fetchClaudeRateLimits).mockResolvedValue(okProvider('claude', 10))
    vi.mocked(fetchCodexRateLimits).mockResolvedValue(okProvider('codex', 20))
    fakeSource.fetch.mockReset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('never reads a disabled source and leaves state as Orca produced it', async () => {
    fakeSource.fetch.mockResolvedValue(snapshot({ cursor: { session: win(50, 300) } }))
    const service = serviceWithSource({ value: false })
    await service.refresh()

    expect(fakeSource.fetch).not.toHaveBeenCalled()
    const state = service.getState()
    expect(state.cursor?.status).toBe('unavailable')
    expect(state.claude?.usageMetadata?.externalSource).toBeUndefined()
  })

  it('stands in for a provider Orca cannot read', async () => {
    vi.mocked(fetchCursorRateLimits).mockResolvedValue(unavailableProvider('cursor'))
    fakeSource.fetch.mockResolvedValue(
      snapshot({ cursor: { session: win(50, 300), planType: 'pro' } })
    )
    const service = serviceWithSource({ value: true })
    await service.refresh()

    const cursor = service.getState().cursor
    expect(cursor).toMatchObject({
      status: 'ok',
      error: null,
      session: win(50, 300),
      planType: 'pro',
      usageMetadata: { externalSource: 'aiuse' }
    })
  })

  it('fills only the Fable window Orca did not produce', async () => {
    fakeSource.fetch.mockResolvedValue(
      snapshot({
        claude: {
          session: win(99, 300),
          weekly: win(99, 10080),
          fableWeekly: win(42, 10080)
        }
      })
    )
    vi.mocked(fetchClaudeRateLimits).mockResolvedValue({
      ...okProvider('claude', 10),
      weekly: win(15, 10080)
    })
    const service = serviceWithSource({ value: true })
    await service.refresh()

    const claude = service.getState().claude
    expect(claude?.status).toBe('ok')
    expect(claude?.session?.usedPercent).toBe(10)
    expect(claude?.weekly?.usedPercent).toBe(15)
    expect(claude?.fableWeekly?.usedPercent).toBe(42)
    expect(claude?.usageMetadata?.externalSource).toBe('aiuse')
  })

  it('completes the cycle and warns when the source throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    fakeSource.fetch.mockRejectedValue(new Error('cache unreadable'))
    const service = serviceWithSource({ value: true })
    await service.refresh()

    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('"aiuse"'),
      expect.objectContaining({ message: 'cache unreadable' })
    )
    const state = service.getState()
    expect(state.claude?.session?.usedPercent).toBe(10)
    expect(state.codex?.session?.usedPercent).toBe(20)
    expect(state.gemini?.status).toBe('ok')
  })

  it('keeps the last source figures through a transient source failure', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    fakeSource.fetch.mockResolvedValueOnce(snapshot({ cursor: { session: win(30, 300) } }))
    const service = serviceWithSource({ value: true })
    await service.refresh()
    fakeSource.fetch.mockRejectedValueOnce(new Error('busy'))
    await service.refresh()

    expect(service.getState().cursor?.session?.usedPercent).toBe(30)
  })

  it('removes only the source figures when the source is switched off', async () => {
    fakeSource.fetch.mockResolvedValue(
      snapshot({
        claude: { fableWeekly: win(42, 10080) },
        cursor: { session: win(50, 300) }
      })
    )
    const enabled = { value: true }
    const service = serviceWithSource(enabled)
    await service.refresh()
    expect(service.getState().claude?.fableWeekly?.usedPercent).toBe(42)

    enabled.value = false
    await service.refresh()

    const state = service.getState()
    expect(fakeSource.fetch).toHaveBeenCalledTimes(1)
    expect(state.claude?.session?.usedPercent).toBe(10)
    expect(state.claude?.fableWeekly ?? null).toBeNull()
    expect(state.claude?.usageMetadata?.externalSource).toBeUndefined()
    expect(state.codex?.session?.usedPercent).toBe(20)
    expect(state.cursor?.status).toBe('unavailable')
  })

  it('reuses cached source figures on a single-provider refresh without re-reading', async () => {
    fakeSource.fetch.mockResolvedValue(snapshot({ claude: { fableWeekly: win(42, 10080) } }))
    const service = serviceWithSource({ value: true })
    await service.refresh()
    fakeSource.fetch.mockClear()

    vi.mocked(fetchClaudeRateLimits).mockResolvedValue(okProvider('claude', 11))
    await service.refreshClaudeForTarget()

    const claude = service.getState().claude
    expect(fakeSource.fetch).not.toHaveBeenCalled()
    expect(claude?.session?.usedPercent).toBe(11)
    expect(claude?.fableWeekly?.usedPercent).toBe(42)
  })
})
