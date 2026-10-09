import type {
  ProviderRateLimits,
  RateLimitBucket,
  RateLimitWindow
} from '../../../shared/rate-limit-types'

/** Orca provider ids an external source may report for. */
export type ExternalUsageProvider = ProviderRateLimits['provider']

/** Ids of the external usage sources Orca knows how to read. Add one here and in the registry. */
export type ExternalUsageSourceId = 'aiuse'

/**
 * Quota windows one external source reports for one Orca provider. Every field
 * is optional: a source contributes only what it knows, and the merge policy
 * (external-usage-merge.ts) only fills what Orca's own fetcher left empty.
 */
export type ExternalProviderUsage = {
  session?: RateLimitWindow | null
  weekly?: RateLimitWindow | null
  fableWeekly?: RateLimitWindow | null
  monthly?: RateLimitWindow | null
  buckets?: RateLimitBucket[]
  planType?: string | null
  /** Account label the source attributes the figures to (email, slot name). */
  account?: string | null
}

export type ExternalUsageSnapshot = {
  sourceId: ExternalUsageSourceId
  /** Unix ms when the source collected the figures (not when Orca read them). */
  collectedAt: number
  providers: Partial<Record<ExternalUsageProvider, ExternalProviderUsage>>
}

export type ExternalUsageFetchOptions = {
  signal: AbortSignal
  /** Override for tests; defaults to os.homedir(). */
  homeDir?: string
  /** Override for tests; defaults to process.env. */
  env?: NodeJS.ProcessEnv
}

/**
 * One external program that reports account quota. Sources are off by default
 * and switched on per source in Settings > Accounts > External usage sources.
 * See docs/reference/external-usage-sources.md for how to add one.
 */
export type ExternalUsageSource = {
  id: ExternalUsageSourceId
  /** Human name for settings and error copy. */
  displayName: string
  /** Boolean GlobalSettings key that enables this source. */
  settingsKey: 'aiuseUsageSourceEnabled'
  /**
   * Null when the source has nothing to say (not installed, no cache yet).
   * Rejects only on a real failure (unparseable data, process error).
   */
  fetch(options: ExternalUsageFetchOptions): Promise<ExternalUsageSnapshot | null>
}
