import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProcessResult, ProcessSpec } from '../../../../shared/child-process/run-process'
import type { ExternalUsageSnapshot } from '../external-usage-source'
import {
  AIUSE_FRESH_THRESHOLD_MS,
  aiuseUsageSource,
  resolveAiuseCachePath
} from './aiuse-usage-source'

const { runProcessMock } = vi.hoisted(() => ({
  runProcessMock: vi.fn<(spec: ProcessSpec) => Promise<ProcessResult>>()
}))

vi.mock('../../../../shared/child-process/run-process', () => ({
  runProcess: runProcessMock
}))

const ok = (): ProcessResult => ({
  code: 0,
  signal: null,
  stdout: '',
  stderr: '',
  timedOut: false
})

const exit = (code: number, stderr = ''): ProcessResult => ({
  code,
  signal: null,
  stdout: '',
  stderr,
  timedOut: false
})

const notInstalled = (): Error => Object.assign(new Error('spawn aiuse ENOENT'), { code: 'ENOENT' })

function snapshotText(collectedAtMs: number, complete = true): string {
  return JSON.stringify({
    schema_version: '1.1',
    complete,
    collected_at: new Date(collectedAtMs).toISOString(),
    disabled_services: {},
    snapshot: {
      collected_at: new Date(collectedAtMs).toISOString(),
      accounts: [
        {
          provider: 'claude',
          account: 'user@example.com',
          plan: 'pro',
          usable_now: true,
          windows: [
            {
              label: 'Claude Code 5-hour',
              used_percent: 42,
              remaining_percent: 58,
              resets_at: null,
              window_minutes: 300,
              reset_description: null,
              state: 'ok',
              pool_family: 'default'
            }
          ]
        }
      ]
    }
  })
}

describe('aiuseUsageSource.fetch', () => {
  let homeDir: string
  let cachePath: string
  let controller: AbortController

  function writeCache(collectedAtMs: number, complete = true): void {
    mkdirSync(join(homeDir, '.cache', 'aiuse', 'snapshots'), {
      recursive: true
    })
    writeFileSync(cachePath, snapshotText(collectedAtMs, complete))
  }

  function fetch(): Promise<ExternalUsageSnapshot | null> {
    return aiuseUsageSource.fetch({
      signal: controller.signal,
      homeDir,
      env: {}
    })
  }

  beforeEach(() => {
    homeDir = mkdtempSync(join(tmpdir(), 'orca-aiuse-source-'))
    cachePath = resolveAiuseCachePath({ homeDir, env: {} })
    controller = new AbortController()
    runProcessMock.mockReset()
  })

  afterEach(() => {
    rmSync(homeDir, { recursive: true, force: true })
  })

  it('resolves the cache path from XDG_CACHE_HOME, else <home>/.cache', () => {
    expect(
      resolveAiuseCachePath({
        homeDir: '/home/person',
        env: { XDG_CACHE_HOME: '/cache' }
      })
    ).toBe(join('/cache', 'aiuse', 'snapshots', 'latest.json'))
    expect(resolveAiuseCachePath({ homeDir: '/home/person', env: {} })).toBe(
      join('/home/person', '.cache', 'aiuse', 'snapshots', 'latest.json')
    )
  })

  it('returns a fresh cache without spawning aiuse', async () => {
    writeCache(Date.now())
    const snapshot = await fetch()
    expect(runProcessMock).not.toHaveBeenCalled()
    expect(snapshot?.sourceId).toBe('aiuse')
    expect(snapshot?.providers.claude?.session).toMatchObject({
      usedPercent: 42,
      windowMinutes: 300
    })
    expect(snapshot?.providers.claude?.planType).toBe('pro')
    expect(snapshot?.collectedAt).toBeGreaterThan(Date.now() - 60_000)
  })

  it('samples once for a stale cache and returns the refreshed file', async () => {
    writeCache(Date.now() - 2 * AIUSE_FRESH_THRESHOLD_MS)
    runProcessMock.mockImplementation(async () => {
      writeCache(Date.now())
      return ok()
    })
    const snapshot = await fetch()
    expect(runProcessMock).toHaveBeenCalledTimes(1)
    const spec = runProcessMock.mock.calls[0]?.[0]
    expect(spec?.program).toBe('aiuse')
    expect(spec?.args).toEqual(['sample'])
    expect(spec?.cwd).toBe(homeDir)
    expect(spec?.timeoutMs).toBe(90_000)
    expect(snapshot?.providers.claude?.session).toMatchObject({
      usedPercent: 42
    })
  })

  it('returns the stale cache when aiuse is not installed', async () => {
    const staleAt = Date.now() - 2 * AIUSE_FRESH_THRESHOLD_MS
    writeCache(staleAt)
    runProcessMock.mockRejectedValue(notInstalled())
    const snapshot = await fetch()
    expect(snapshot?.collectedAt).toBe(staleAt)
    expect(snapshot?.providers.claude?.session).toMatchObject({
      usedPercent: 42
    })
  })

  it('treats a shell "command not found" exit as not installed', async () => {
    const staleAt = Date.now() - 2 * AIUSE_FRESH_THRESHOLD_MS
    writeCache(staleAt)
    runProcessMock.mockResolvedValue(exit(127, 'zsh: command not found: aiuse'))
    const snapshot = await fetch()
    expect(snapshot?.collectedAt).toBe(staleAt)
  })

  it('returns null when aiuse is not installed and no cache exists', async () => {
    runProcessMock.mockRejectedValue(notInstalled())
    await expect(fetch()).resolves.toBeNull()
  })

  it('treats an incomplete cache write as missing and samples', async () => {
    writeCache(Date.now() - 2 * AIUSE_FRESH_THRESHOLD_MS, false)
    runProcessMock.mockImplementation(async () => {
      writeCache(Date.now(), true)
      return ok()
    })
    const snapshot = await fetch()
    expect(runProcessMock).toHaveBeenCalledTimes(1)
    expect(snapshot?.providers.claude?.session).toMatchObject({
      usedPercent: 42
    })
  })

  it('returns null when the file stays unreadable after a successful sample', async () => {
    writeCache(Date.now() - 2 * AIUSE_FRESH_THRESHOLD_MS, false)
    runProcessMock.mockResolvedValue(ok())
    await expect(fetch()).resolves.toBeNull()
  })

  it('rejects when aiuse sample fails for a real reason', async () => {
    writeCache(Date.now() - 2 * AIUSE_FRESH_THRESHOLD_MS)
    runProcessMock.mockResolvedValue(exit(2, 'collector blew up'))
    await expect(fetch()).rejects.toThrow('aiuse sample failed')
  })

  it('rejects when the spawn fails for a reason other than ENOENT', async () => {
    writeCache(Date.now() - 2 * AIUSE_FRESH_THRESHOLD_MS)
    runProcessMock.mockRejectedValue(Object.assign(new Error('spawn EACCES'), { code: 'EACCES' }))
    await expect(fetch()).rejects.toThrow('EACCES')
  })

  it('shares one in-flight sample between overlapping fetches', async () => {
    writeCache(Date.now() - 2 * AIUSE_FRESH_THRESHOLD_MS)
    // Why an array: a plain `let resolve` gets narrowed to null at the later
    // call site because the assignment happens inside the mock's callback.
    const sampleResolvers: ((result: ProcessResult) => void)[] = []
    runProcessMock.mockImplementation(
      () =>
        new Promise<ProcessResult>((resolve) => {
          sampleResolvers.push(resolve)
        })
    )
    const first = fetch()
    const second = fetch()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(runProcessMock).toHaveBeenCalledTimes(1)
    writeCache(Date.now())
    for (const resolve of sampleResolvers) {
      resolve(ok())
    }
    const [firstSnapshot, secondSnapshot] = await Promise.all([first, second])
    expect(firstSnapshot?.providers.claude?.session).toMatchObject({
      usedPercent: 42
    })
    expect(secondSnapshot?.providers.claude?.session).toMatchObject({
      usedPercent: 42
    })
  })
})
