import { describe, expect, it } from 'vitest'

import { decodeAccountsSnapshot } from './accounts-snapshot'

function makeSnapshot(): unknown {
  return {
    extensionField: { retained: true },
    claude: {
      accounts: [],
      activeAccountId: null,
      activeAccountIdsByRuntime: { host: null, wsl: {} }
    },
    codex: {
      accounts: [
        {
          id: 'codex-host',
          email: 'host@example.com',
          managedHomeRuntime: 'host',
          wslDistro: null,
          updatedAt: 100,
          extensionField: 'account-extra'
        }
      ],
      activeAccountId: 'codex-host',
      activeAccountIdsByRuntime: {
        host: 'codex-host',
        wsl: { Ubuntu: 'codex-wsl' }
      }
    },
    rateLimits: {
      extensionField: 'limits-extra',
      claude: null,
      codex: {
        provider: 'codex',
        session: {
          usedPercent: 100,
          windowMinutes: 300,
          resetsAt: 200,
          resetDescription: 'soon'
        },
        weekly: null,
        rateLimitResetCredits: {
          availableCount: 1,
          totalEarnedCount: 2,
          nextExpiresAt: 300,
          credits: [{ status: 'available', expiresAt: 300, grantedAt: 50 }]
        },
        updatedAt: 100,
        error: null,
        status: 'ok',
        extensionField: 'provider-extra'
      },
      claudeTarget: { runtime: 'host', wslDistro: null },
      codexTarget: { runtime: 'host', wslDistro: null },
      inactiveClaudeAccounts: [],
      inactiveCodexAccounts: [
        {
          accountId: 'codex-inactive',
          rateLimits: null,
          updatedAt: 99,
          isFetching: false
        }
      ]
    }
  }
}

const EXTRA_PROVIDER_SLOTS = [
  ['gemini', 'gemini'],
  ['opencodeGo', 'opencode-go'],
  ['kimi', 'kimi'],
  ['antigravity', 'antigravity'],
  ['minimax', 'minimax'],
  ['grok', 'grok'],
  ['cursor', 'cursor']
] as const

function makeWindow(usedPercent: number): Record<string, unknown> {
  return { usedPercent, windowMinutes: 300, resetsAt: 500, resetDescription: null }
}

function makeLimits(provider: string): Record<string, unknown> {
  return {
    provider,
    session: makeWindow(10),
    weekly: makeWindow(20),
    fableWeekly: makeWindow(30),
    monthly: makeWindow(40),
    buckets: [
      { ...makeWindow(50), name: 'Auto' },
      { ...makeWindow(60), name: 'API' }
    ],
    updatedAt: 100,
    error: null,
    status: 'ok'
  }
}

function setPath(root: unknown, path: string[], value: unknown): void {
  let current: unknown = root
  for (const segment of path.slice(0, -1)) {
    if (!current || typeof current !== 'object' || Array.isArray(current)) {
      throw new Error(`Invalid fixture path: ${path.join('.')}`)
    }
    current = (current as Record<string, unknown>)[segment]
  }
  if (!current || typeof current !== 'object' || Array.isArray(current)) {
    throw new Error(`Invalid fixture path: ${path.join('.')}`)
  }
  const record = current as Record<string, unknown>
  record[path.at(-1)!] = value
}

describe('decodeAccountsSnapshot', () => {
  it('validates nested account/rate-limit state and preserves forward-compatible fields', () => {
    const snapshot = decodeAccountsSnapshot(makeSnapshot())

    expect(snapshot.extensionField).toEqual({ retained: true })
    expect(snapshot.codex.accounts[0]?.extensionField).toBe('account-extra')
    expect(snapshot.rateLimits.extensionField).toBe('limits-extra')
    expect(snapshot.rateLimits.codex?.extensionField).toBe('provider-extra')
  })

  it('defaults missing runtime targets for older host-only snapshots', () => {
    const raw = makeSnapshot() as {
      rateLimits: { claudeTarget?: unknown; codexTarget?: unknown }
    }
    delete raw.rateLimits.claudeTarget
    delete raw.rateLimits.codexTarget

    const snapshot = decodeAccountsSnapshot(raw)

    expect(snapshot.rateLimits.claudeTarget).toEqual({ runtime: 'host', wslDistro: null })
    expect(snapshot.rateLimits.codexTarget).toEqual({ runtime: 'host', wslDistro: null })
  })

  it.each([
    ['account arrays', ['codex', 'accounts'], {}],
    ['active account IDs', ['codex', 'activeAccountId'], 42],
    ['runtime selections', ['codex', 'activeAccountIdsByRuntime', 'wsl'], []],
    ['targets', ['rateLimits', 'codexTarget', 'runtime'], 'remote'],
    ['provider identity', ['rateLimits', 'codex', 'provider'], 'claude'],
    ['inactive account arrays', ['rateLimits', 'inactiveCodexAccounts'], {}],
    ['window percentages', ['rateLimits', 'codex', 'session', 'usedPercent'], 101],
    ['credit counts', ['rateLimits', 'codex', 'rateLimitResetCredits', 'availableCount'], -1],
    [
      'credit status',
      ['rateLimits', 'codex', 'rateLimitResetCredits', 'credits'],
      [{ status: '', expiresAt: 300, grantedAt: 50 }]
    ],
    ['credit expiry', ['rateLimits', 'codex', 'rateLimitResetCredits', 'nextExpiresAt'], 'soon']
  ] satisfies Array<[string, string[], unknown]>)('rejects malformed %s', (_name, path, value) => {
    const snapshot = makeSnapshot()
    setPath(snapshot, path, value)

    expect(() => decodeAccountsSnapshot(snapshot)).toThrow('Invalid accounts snapshot from host')
  })

  it('decodes every provider slot with its detailed windows and metadata', () => {
    const raw = makeSnapshot()
    for (const [slot, provider] of EXTRA_PROVIDER_SLOTS) {
      setPath(raw, ['rateLimits', slot], makeLimits(provider))
    }
    setPath(raw, ['rateLimits', 'codex', 'planType'], 'plus')
    setPath(raw, ['rateLimits', 'codex', 'usageMetadata'], {
      externalSource: 'aiuse',
      externalCollectedAt: 90,
      source: 'cli'
    })

    const snapshot = decodeAccountsSnapshot(raw)

    for (const [slot, provider] of EXTRA_PROVIDER_SLOTS) {
      expect(snapshot.rateLimits[slot]?.provider).toBe(provider)
    }
    const cursor = snapshot.rateLimits.cursor
    expect(cursor?.fableWeekly?.usedPercent).toBe(30)
    expect(cursor?.monthly?.usedPercent).toBe(40)
    expect(cursor?.buckets?.map((bucket) => bucket.name)).toEqual(['Auto', 'API'])
    expect(snapshot.rateLimits.codex?.planType).toBe('plus')
    expect(snapshot.rateLimits.codex?.usageMetadata?.externalSource).toBe('aiuse')
    expect(snapshot.rateLimits.codex?.usageMetadata?.source).toBe('cli')
  })

  it('decodes a host that omits the newer provider slots and metadata', () => {
    const snapshot = decodeAccountsSnapshot(makeSnapshot())

    for (const [slot] of EXTRA_PROVIDER_SLOTS) {
      expect(snapshot.rateLimits[slot]).toBeUndefined()
    }
    expect(snapshot.rateLimits.codex?.planType).toBeUndefined()
    expect(snapshot.rateLimits.codex?.usageMetadata).toBeUndefined()
  })

  it('keeps a null provider slot as null', () => {
    const raw = makeSnapshot()
    setPath(raw, ['rateLimits', 'cursor'], null)

    expect(decodeAccountsSnapshot(raw).rateLimits.cursor).toBeNull()
  })

  it.each([
    ['an unknown provider id', { ...makeLimits('cursor'), provider: 'future-agent' }],
    ['the wrong provider id', makeLimits('grok')],
    ['a malformed window', { ...makeLimits('cursor'), monthly: { usedPercent: 'lots' } }]
  ])('drops a newer provider slot carrying %s without rejecting the snapshot', (_name, value) => {
    const raw = makeSnapshot()
    setPath(raw, ['rateLimits', 'cursor'], value)
    setPath(raw, ['rateLimits', 'gemini'], makeLimits('gemini'))

    const snapshot = decodeAccountsSnapshot(raw)

    expect(snapshot.rateLimits.cursor).toBeUndefined()
    expect(snapshot.rateLimits.gemini?.provider).toBe('gemini')
    expect(snapshot.rateLimits.codex?.provider).toBe('codex')
  })

  it('still rejects an unknown provider id in the Codex slot, which gates account actions', () => {
    const snapshot = makeSnapshot()
    setPath(snapshot, ['rateLimits', 'codex', 'provider'], 'future-agent')

    expect(() => decodeAccountsSnapshot(snapshot)).toThrow('Invalid accounts snapshot from host')
  })

  it('drops malformed decorative metadata instead of rejecting the snapshot', () => {
    const snapshot = makeSnapshot()
    setPath(snapshot, ['rateLimits', 'codex', 'planType'], 7)
    setPath(snapshot, ['rateLimits', 'codex', 'usageMetadata'], { externalSource: 42 })

    const decoded = decodeAccountsSnapshot(snapshot)

    expect(decoded.rateLimits.codex?.planType).toBeUndefined()
    expect(decoded.rateLimits.codex?.usageMetadata?.externalSource).toBeUndefined()
  })

  it('rejects a host target that smuggles a WSL distro', () => {
    const snapshot = makeSnapshot()
    setPath(snapshot, ['rateLimits', 'codexTarget', 'wslDistro'], 'Ubuntu')

    expect(() => decodeAccountsSnapshot(snapshot)).toThrow('Invalid accounts snapshot from host')
  })
})
