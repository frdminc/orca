import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseAiuseSnapshot } from './aiuse-snapshot-schema'

const fixtureText = readFileSync(
  join(__dirname, '__fixtures__', 'aiuse-latest-snapshot.json'),
  'utf-8'
)

describe('parseAiuseSnapshot', () => {
  it('parses the real aiuse snapshot fixture', () => {
    const snapshot = parseAiuseSnapshot(fixtureText)
    expect(snapshot).not.toBeNull()
    expect(snapshot?.collectedAt).toBe('2026-10-09T11:25:21.604082+00:00')
    expect(snapshot?.accounts.map((account) => account.provider)).toEqual([
      'claude',
      'codex',
      'cursor',
      'opencode-go',
      'zai'
    ])
    expect(snapshot?.disabledServices).toHaveProperty(
      'grok',
      expect.stringContaining('SuperGrok quota reserved')
    )
  })

  it('keeps the window fields the mapping reads, including null optionals', () => {
    const snapshot = parseAiuseSnapshot(fixtureText)
    const fable = snapshot?.accounts[0]?.windows[2]
    expect(fable).toMatchObject({
      label: 'Claude Code weekly — Fable',
      used_percent: 3,
      resets_at: '2026-10-16T10:00:00.301406+00:00',
      window_minutes: null,
      reset_description: '6d 22h',
      pool_family: 'fable',
      quota_scope: 'model_sublimit'
    })
  })

  it('prefers .snapshot over the flat legacy fields when both are present', () => {
    const text = JSON.stringify({
      complete: true,
      collected_at: '2026-10-09T10:00:00+00:00',
      accounts: [
        {
          provider: 'claude',
          account: null,
          plan: null,
          usable_now: true,
          windows: []
        }
      ],
      snapshot: {
        collected_at: '2026-10-09T11:00:00+00:00',
        accounts: [
          {
            provider: 'codex',
            account: null,
            plan: 'plus',
            usable_now: true,
            windows: []
          }
        ]
      }
    })
    const snapshot = parseAiuseSnapshot(text)
    expect(snapshot?.collectedAt).toBe('2026-10-09T11:00:00+00:00')
    expect(snapshot?.accounts).toHaveLength(1)
    expect(snapshot?.accounts[0]?.provider).toBe('codex')
  })

  it('parses the older flat shape without a .snapshot wrapper', () => {
    const text = JSON.stringify({
      complete: true,
      collected_at: '2026-10-09T09:00:00+00:00',
      accounts: [
        {
          provider: 'kimi',
          account: null,
          plan: null,
          usable_now: true,
          windows: []
        }
      ]
    })
    const snapshot = parseAiuseSnapshot(text)
    expect(snapshot?.collectedAt).toBe('2026-10-09T09:00:00+00:00')
    expect(snapshot?.accounts[0]?.provider).toBe('kimi')
    expect(snapshot?.disabledServices).toEqual({})
  })

  it('returns null for invalid JSON', () => {
    expect(parseAiuseSnapshot('{not json')).toBeNull()
  })

  it('returns null when complete is false (an in-progress write)', () => {
    const text = JSON.stringify({
      complete: false,
      collected_at: '2026-10-09T09:00:00+00:00',
      accounts: []
    })
    expect(parseAiuseSnapshot(text)).toBeNull()
  })

  it('returns null when complete is missing', () => {
    const text = JSON.stringify({
      collected_at: '2026-10-09T09:00:00+00:00',
      accounts: []
    })
    expect(parseAiuseSnapshot(text)).toBeNull()
  })

  it('returns null when the payload does not match the contract', () => {
    expect(parseAiuseSnapshot(JSON.stringify({ complete: true }))).toBeNull()
    expect(
      parseAiuseSnapshot(
        JSON.stringify({
          complete: true,
          collected_at: '2026-10-09T09:00:00+00:00',
          snapshot: {
            accounts: [{ provider: 7, usable_now: true, windows: [] }]
          }
        })
      )
    ).toBeNull()
  })

  it('returns null when collected_at is missing or not ISO 8601', () => {
    expect(parseAiuseSnapshot(JSON.stringify({ complete: true, accounts: [] }))).toBeNull()
    expect(
      parseAiuseSnapshot(
        JSON.stringify({
          complete: true,
          collected_at: 'yesterday-ish',
          accounts: []
        })
      )
    ).toBeNull()
  })

  it('keeps accounts for providers Orca does not map; the mapping layer skips them', () => {
    const text = JSON.stringify({
      complete: true,
      collected_at: '2026-10-09T09:00:00+00:00',
      accounts: [
        {
          provider: 'zai',
          account: null,
          plan: 'lite',
          usable_now: true,
          windows: []
        }
      ]
    })
    expect(parseAiuseSnapshot(text)?.accounts[0]?.provider).toBe('zai')
  })
})
