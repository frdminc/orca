import { createElement } from 'react'
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MobileHomeAccountUsageCards } from './MobileHomeAccountUsageCards'
import type { AccountsSnapshot, ProviderRateLimits } from '../components/AccountUsage'
import type { HostProfile } from '../transport/types'

const storage = vi.hoisted(() => new Map<string, string>())

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      storage.set(key, value)
    }
  }
}))
vi.mock('react-native', () => ({
  ActivityIndicator: 'ActivityIndicator',
  Pressable: 'Pressable',
  StyleSheet: { create: (styles: unknown) => styles },
  Text: 'Text',
  View: 'View'
}))
vi.mock('expo-router', async () => {
  const React = await import('react')
  return {
    useFocusEffect(effect: () => void | (() => void)): void {
      React.useEffect(effect, [effect])
    }
  }
})
vi.mock('../components/AgentIcons', () => ({ ClaudeIcon: 'ClaudeIcon', OpenAIIcon: 'OpenAIIcon' }))

let renderer: ReactTestRenderer | undefined

afterEach(() => {
  act(() => renderer?.unmount())
  renderer = undefined
  storage.clear()
})

function window(usedPercent: number) {
  return { usedPercent, windowMinutes: 300, resetsAt: null, resetDescription: null }
}

function limits(overrides: Partial<ProviderRateLimits>): ProviderRateLimits {
  return {
    provider: 'claude',
    session: null,
    weekly: null,
    updatedAt: 1,
    error: null,
    status: 'ok',
    ...overrides
  }
}

const SNAPSHOT: AccountsSnapshot = {
  claude: { accounts: [], activeAccountId: null },
  codex: { accounts: [], activeAccountId: null },
  rateLimits: {
    claude: limits({ session: window(10), weekly: window(20), fableWeekly: window(30) }),
    codex: null,
    claudeTarget: { runtime: 'host', wslDistro: null },
    codexTarget: { runtime: 'host', wslDistro: null },
    inactiveClaudeAccounts: [],
    inactiveCodexAccounts: [],
    cursor: limits({
      provider: 'cursor',
      monthly: window(40),
      buckets: [{ ...window(50), name: 'Auto' }],
      usageMetadata: { externalSource: 'aiuse' }
    }),
    gemini: limits({ provider: 'gemini', status: 'unavailable' })
  }
}

const HOST: HostProfile = {
  id: 'host-1',
  name: 'Desk',
  endpoint: 'ws://127.0.0.1:1',
  deviceToken: 'token',
  publicKeyB64: 'key',
  lastConnected: 0
}

async function renderCards(): Promise<string[]> {
  await act(async () => {
    renderer = create(
      createElement(MobileHomeAccountUsageCards, {
        items: [{ host: HOST, snapshot: SNAPSHOT }],
        onOpen: () => {}
      })
    )
  })
  if (!renderer) {
    throw new Error('cards did not render')
  }
  return renderer.root
    .findAll((node: ReactTestInstance) => String(node.type) === 'Text')
    .map((node) => node.children.join(''))
}

describe('MobileHomeAccountUsageCards', () => {
  it('lists exactly Claude and Codex with their 5h/7d bars by default', async () => {
    const texts = await renderCards()

    expect(texts).toContain('System default')
    expect(texts).toContain('5h')
    expect(texts).not.toContain('Cursor')
    expect(texts).not.toContain('Fable weekly')
    expect(texts).not.toContain('via aiuse')
  })

  it('adds every shown provider and its detailed windows when all providers are on', async () => {
    storage.set('orca:showAllUsageProvidersEnabled', 'true')

    const texts = await renderCards()

    expect(texts).toEqual(
      expect.arrayContaining(['Fable weekly', 'Cursor', 'Monthly', 'Auto', 'via aiuse'])
    )
    expect(texts).not.toContain('Gemini')
  })
})
