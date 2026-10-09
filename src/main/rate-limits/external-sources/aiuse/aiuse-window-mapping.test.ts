import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseAiuseSnapshot, type AiuseAccount, type AiuseWindow } from './aiuse-snapshot-schema'
import { mapAiuseAccountsToProviders } from './aiuse-window-mapping'

function window(overrides: Partial<AiuseWindow> & { label: string }): AiuseWindow {
  return { used_percent: 0, ...overrides }
}

function account(overrides: Partial<AiuseAccount> & { provider: string }): AiuseAccount {
  return {
    account: null,
    plan: null,
    usable_now: true,
    windows: [],
    ...overrides
  }
}

describe('mapAiuseAccountsToProviders', () => {
  it('maps the real fixture: slots, buckets, plan, and skips unmapped or disabled providers', () => {
    const fixture = readFileSync(
      join(__dirname, '__fixtures__', 'aiuse-latest-snapshot.json'),
      'utf-8'
    )
    const snapshot = parseAiuseSnapshot(fixture)
    if (!snapshot) {
      throw new Error('aiuse fixture failed to parse')
    }
    const providers = mapAiuseAccountsToProviders(snapshot.accounts, snapshot.disabledServices)

    expect(Object.keys(providers).sort()).toEqual(['claude', 'codex', 'cursor', 'opencode-go'])

    const claude = providers.claude
    expect(claude?.session).toMatchObject({
      usedPercent: 6,
      windowMinutes: 300
    })
    expect(claude?.weekly).toMatchObject({
      usedPercent: 2,
      windowMinutes: 10080
    })
    expect(claude?.fableWeekly).toMatchObject({
      usedPercent: 3,
      // window_minutes is null in the snapshot; the label infers a weekly span.
      windowMinutes: 10080
    })
    expect(claude?.planType).toBeNull()
    expect(claude?.account).toBe('user@example.com')

    expect(providers.codex?.planType).toBe('plus')
    expect(providers['opencode-go']?.monthly).toMatchObject({
      usedPercent: 100,
      windowMinutes: 43200
    })
  })

  it('maps Claude windows to session, weekly, and fableWeekly', () => {
    const providers = mapAiuseAccountsToProviders(
      [
        account({
          provider: 'claude',
          windows: [
            window({
              label: 'Claude Code 5-hour',
              used_percent: 40,
              window_minutes: 300,
              resets_at: '2026-10-09T16:00:00Z',
              reset_description: '4h'
            }),
            window({
              label: 'Claude Code weekly',
              used_percent: 10,
              window_minutes: 10080
            }),
            window({
              label: 'Claude Code weekly — Fable',
              used_percent: 20,
              window_minutes: null,
              pool_family: 'fable'
            })
          ]
        })
      ],
      {}
    )
    const claude = providers.claude
    expect(claude?.session).toEqual({
      usedPercent: 40,
      windowMinutes: 300,
      resetsAt: Date.parse('2026-10-09T16:00:00Z'),
      resetDescription: '4h'
    })
    expect(claude?.weekly).toMatchObject({
      usedPercent: 10,
      windowMinutes: 10080
    })
    expect(claude?.fableWeekly).toMatchObject({
      usedPercent: 20,
      windowMinutes: 10080
    })
    expect(claude?.buckets).toBeUndefined()
  })

  it('detects the Fable window by label when pool_family is absent', () => {
    const providers = mapAiuseAccountsToProviders(
      [
        account({
          provider: 'claude',
          windows: [
            window({ label: 'Weekly', used_percent: 1, window_minutes: 10080 }),
            window({
              label: 'Fable weekly',
              used_percent: 2,
              window_minutes: 10080
            })
          ]
        })
      ],
      {}
    )
    expect(providers.claude?.weekly).toMatchObject({ usedPercent: 1 })
    expect(providers.claude?.fableWeekly).toMatchObject({ usedPercent: 2 })
  })

  it('maps four monthly Cursor pools to monthly plus three buckets', () => {
    const pools = ['included', 'auto', 'other models', 'grok bot'].map((pool, index) =>
      window({
        label: `Cursor ${pool}`,
        used_percent: 25 * (index + 1),
        window_minutes: 44640,
        resets_at: '2026-11-02T23:22:27+00:00'
      })
    )
    const providers = mapAiuseAccountsToProviders(
      [account({ provider: 'cursor', plan: 'Cursor Pro', windows: pools })],
      {}
    )
    const cursor = providers.cursor
    expect(cursor?.monthly).toMatchObject({
      usedPercent: 25,
      windowMinutes: 44640
    })
    expect(cursor?.buckets?.map((bucket) => bucket.name)).toEqual([
      'Cursor auto',
      'Cursor other models',
      'Cursor grok bot'
    ])
    expect(cursor?.planType).toBe('Cursor Pro')
    expect(cursor?.session).toBeUndefined()
  })

  it('gives a 7-day pool the weekly slot before monthly pools, as in the real snapshot', () => {
    const providers = mapAiuseAccountsToProviders(
      [
        account({
          provider: 'cursor',
          windows: [
            window({
              label: 'Grok Bot',
              used_percent: 96.6,
              window_minutes: 10080
            }),
            window({
              label: 'Cursor included',
              used_percent: 86.6,
              window_minutes: 44640
            }),
            window({
              label: 'Cursor Auto',
              used_percent: 86.2,
              window_minutes: 44640
            }),
            window({
              label: 'Cursor other models',
              used_percent: 100,
              window_minutes: 44640
            })
          ]
        })
      ],
      {}
    )
    const cursor = providers.cursor
    expect(cursor?.weekly).toMatchObject({ usedPercent: 96.6 })
    expect(cursor?.monthly).toMatchObject({ usedPercent: 86.6 })
    expect(cursor?.buckets?.map((bucket) => bucket.name)).toEqual([
      'Cursor Auto',
      'Cursor other models'
    ])
  })

  it('sends duplicate windows for a taken slot, and windows with no slot, to buckets', () => {
    const providers = mapAiuseAccountsToProviders(
      [
        account({
          provider: 'claude',
          windows: [
            window({
              label: 'first 5-hour',
              used_percent: 10,
              window_minutes: 300
            }),
            window({
              label: 'second 5-hour',
              used_percent: 20,
              window_minutes: 300
            }),
            window({
              label: 'odd daily window',
              used_percent: 30,
              window_minutes: 1440
            })
          ]
        })
      ],
      {}
    )
    const claude = providers.claude
    expect(claude?.session).toMatchObject({ usedPercent: 10 })
    expect(claude?.buckets?.map((bucket) => bucket.name)).toEqual([
      'second 5-hour',
      'odd daily window'
    ])
  })

  it('skips providers with no Orca counterpart, like zai', () => {
    const providers = mapAiuseAccountsToProviders(
      [
        account({
          provider: 'zai',
          plan: 'lite',
          windows: [window({ label: 'z.ai weekly' })]
        })
      ],
      {}
    )
    expect(Object.keys(providers)).toEqual([])
  })

  it('infers window minutes from the label when window_minutes is null', () => {
    const providers = mapAiuseAccountsToProviders(
      [
        account({
          provider: 'kimi',
          windows: [
            window({
              label: 'Kimi 5h block',
              used_percent: 1,
              window_minutes: null
            }),
            window({
              label: 'Kimi weekly',
              used_percent: 2,
              window_minutes: null
            }),
            window({
              label: 'Kimi monthly',
              used_percent: 3,
              window_minutes: null
            }),
            window({
              label: 'Kimi mystery',
              used_percent: 4,
              window_minutes: null
            })
          ]
        })
      ],
      {}
    )
    expect(providers.kimi?.session).toMatchObject({
      usedPercent: 1,
      windowMinutes: 300
    })
    expect(providers.kimi?.weekly).toMatchObject({
      usedPercent: 2,
      windowMinutes: 10080
    })
    expect(providers.kimi?.monthly).toMatchObject({
      usedPercent: 3,
      windowMinutes: 43200
    })
    expect(providers.kimi?.buckets?.[0]).toMatchObject({
      name: 'Kimi mystery',
      windowMinutes: 0
    })
  })

  it('clamps used_percent into 0..100 and maps unknown resets to null', () => {
    const providers = mapAiuseAccountsToProviders(
      [
        account({
          provider: 'grok',
          windows: [
            window({
              label: 'Grok 5-hour',
              used_percent: 114.5,
              window_minutes: 300,
              resets_at: 'not a date'
            }),
            window({
              label: 'Grok weekly',
              used_percent: -3,
              window_minutes: 10080
            })
          ]
        })
      ],
      {}
    )
    expect(providers.grok?.session).toEqual({
      usedPercent: 100,
      windowMinutes: 300,
      resetsAt: null,
      resetDescription: null
    })
    expect(providers.grok?.weekly).toMatchObject({ usedPercent: 0 })
  })

  it('drops providers disabled in aiuse', () => {
    const providers = mapAiuseAccountsToProviders(
      [
        account({
          provider: 'grok',
          windows: [window({ label: 'Grok 5-hour' })]
        })
      ],
      { grok: 'operator reserved' }
    )
    expect(providers.grok).toBeUndefined()
  })

  it('prefers the first usable account and falls back to the first account', () => {
    const exhausted = account({
      provider: 'codex',
      account: 'first@example.com',
      plan: 'expired',
      usable_now: false,
      windows: [
        window({
          label: 'Codex 5-hour',
          used_percent: 100,
          window_minutes: 300
        })
      ]
    })
    const usable = account({
      provider: 'codex',
      account: 'second@example.com',
      plan: 'plus',
      usable_now: true,
      windows: [window({ label: 'Codex 5-hour', used_percent: 5, window_minutes: 300 })]
    })
    expect(mapAiuseAccountsToProviders([exhausted, usable], {}).codex?.account).toBe(
      'second@example.com'
    )
    expect(
      mapAiuseAccountsToProviders([exhausted, { ...usable, usable_now: false }], {}).codex?.account
    ).toBe('first@example.com')
  })
})
