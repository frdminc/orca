import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '../../../../shared/child-process/run-process'
import type { ProcessResult } from '../../../../shared/child-process/run-process'
import type {
  ExternalUsageFetchOptions,
  ExternalUsageSnapshot,
  ExternalUsageSource
} from '../external-usage-source'
import { parseAiuseSnapshot, type AiuseSnapshot } from './aiuse-snapshot-schema'
import { mapAiuseAccountsToProviders } from './aiuse-window-mapping'

// aiuse's analysis.fresh_threshold_seconds default: past that the cache is
// stale and `aiuse sample` (self-throttling, returns fast when not due) is the
// sanctioned refresh. Never `aiuse --json`/`--live`/`--force`.
export const AIUSE_FRESH_THRESHOLD_MS = 1_500_000

const AIUSE_SAMPLE_TIMEOUT_MS = 90_000

export type AiuseSnapshotRead = {
  snapshot: AiuseSnapshot
  /** Unix ms parsed from the snapshot's collected_at. */
  collectedAtMs: number
}

export function resolveAiuseCachePath(options: {
  homeDir?: string
  env?: NodeJS.ProcessEnv
}): string {
  const env = options.env ?? process.env
  // Why truthiness: the XDG spec treats an empty XDG_CACHE_HOME as unset.
  const cacheRoot = env.XDG_CACHE_HOME || join(options.homeDir ?? homedir(), '.cache')
  return join(cacheRoot, 'aiuse', 'snapshots', 'latest.json')
}

/** Read and parse aiuse's cache; null means absent, incomplete, or unparseable. */
export async function readAiuseSnapshotFile(path: string): Promise<AiuseSnapshotRead | null> {
  let text: string
  try {
    text = await readFile(path, 'utf-8')
  } catch {
    return null
  }
  const snapshot = parseAiuseSnapshot(text)
  if (!snapshot) {
    return null
  }
  const collectedAtMs = Date.parse(snapshot.collectedAt)
  return Number.isFinite(collectedAtMs) ? { snapshot, collectedAtMs } : null
}

function toExternalSnapshot(read: AiuseSnapshotRead): ExternalUsageSnapshot {
  return {
    sourceId: 'aiuse',
    collectedAt: read.collectedAtMs,
    providers: mapAiuseAccountsToProviders(read.snapshot.accounts, read.snapshot.disabledServices)
  }
}

function isEntryNotFound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}

function isBinaryNotFoundResult(result: ProcessResult): boolean {
  return (
    result.code !== null &&
    result.code !== 0 &&
    /command not found/i.test(`${result.stderr}\n${result.stdout}`)
  )
}

type AiuseSampleOutcome = 'sampled' | 'not-installed' | 'cancelled'

let inFlightSample: Promise<AiuseSampleOutcome> | null = null

function runAiuseSample(options: ExternalUsageFetchOptions): Promise<AiuseSampleOutcome> {
  if (!inFlightSample) {
    // One sample per process: overlapping fetch cycles share it instead of
    // spawning a second `aiuse sample`.
    const promise = (async (): Promise<AiuseSampleOutcome> => {
      let result: ProcessResult
      try {
        result = await runProcess({
          program: 'aiuse',
          args: ['sample'],
          cwd: options.homeDir,
          timeoutMs: AIUSE_SAMPLE_TIMEOUT_MS,
          signal: options.signal
        })
      } catch (error) {
        if (isEntryNotFound(error)) {
          return 'not-installed'
        }
        throw error
      }
      if (result.code === 0) {
        return 'sampled'
      }
      if (isBinaryNotFoundResult(result)) {
        return 'not-installed'
      }
      if (result.code === null && options.signal.aborted) {
        return 'cancelled'
      }
      throw new Error(
        `aiuse sample failed (exit ${result.code ?? 'killed'}${
          result.timedOut ? ', timed out' : ''
        }): ${result.stderr.trim()}`
      )
    })()
    inFlightSample = promise
    const clearInFlight = (): void => {
      if (inFlightSample === promise) {
        inFlightSample = null
      }
    }
    void promise.then(clearInFlight, clearInFlight)
  }
  return inFlightSample
}

async function fetchAiuseUsage(
  options: ExternalUsageFetchOptions
): Promise<ExternalUsageSnapshot | null> {
  const cachePath = resolveAiuseCachePath(options)
  const existing = await readAiuseSnapshotFile(cachePath)
  if (existing && Date.now() - existing.collectedAtMs <= AIUSE_FRESH_THRESHOLD_MS) {
    return toExternalSnapshot(existing)
  }
  const outcome = await runAiuseSample(options)
  if (outcome === 'not-installed') {
    // Stale beats nothing: the service shows the figures with their age.
    return existing ? toExternalSnapshot(existing) : null
  }
  if (outcome === 'cancelled') {
    return null
  }
  const refreshed = await readAiuseSnapshotFile(cachePath)
  return refreshed ? toExternalSnapshot(refreshed) : null
}

export const aiuseUsageSource: ExternalUsageSource = {
  id: 'aiuse',
  displayName: 'aiuse',
  settingsKey: 'aiuseUsageSourceEnabled',
  fetch: fetchAiuseUsage
}
