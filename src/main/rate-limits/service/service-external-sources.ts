import { EXTERNAL_USAGE_SOURCES } from '../external-sources/external-usage-source-registry'
import { mergeExternalProviderUsage } from '../external-sources/external-usage-merge'
import type {
  ExternalProviderUsage,
  ExternalUsageProvider,
  ExternalUsageSnapshot,
  ExternalUsageSourceId
} from '../external-sources/external-usage-source'
import { RateLimitServiceFetchPolicy } from './service-fetch-policy'
import type { ProviderRateLimits } from './service-types'

export type CollectedExternalProviderUsage = {
  usage: ExternalProviderUsage
  sourceId: ExternalUsageSourceId
  collectedAt: number
}

export type ExternalUsageByProvider = Map<ExternalUsageProvider, CollectedExternalProviderUsage>

export abstract class RateLimitServiceExternalSources extends RateLimitServiceFetchPolicy {
  protected enabledExternalSourcesResolver: (() => ExternalUsageSourceId[]) | null = null
  // Why: a transient source failure keeps the last figures instead of blanking providers Orca cannot read itself.
  protected externalUsageSnapshots = new Map<ExternalUsageSourceId, ExternalUsageSnapshot>()

  private getEnabledExternalSourceIds(): Set<ExternalUsageSourceId> {
    try {
      return new Set(this.enabledExternalSourcesResolver?.() ?? [])
    } catch (error) {
      console.warn('[rate-limits] Failed to resolve enabled external usage sources:', error)
      return new Set()
    }
  }

  /**
   * Reads every enabled source once; never rejects, so it cannot fail a fetch cycle.
   * Returns synchronously when every source is off so a disabled feature adds no await to the cycle.
   */
  protected collectExternalUsage(
    signal: AbortSignal
  ): ExternalUsageByProvider | Promise<ExternalUsageByProvider> {
    const enabled = this.getEnabledExternalSourceIds()
    if (enabled.size === 0) {
      // Why: re-enabling must not resurrect figures from before the switch was turned off.
      this.externalUsageSnapshots.clear()
      return new Map()
    }
    return this.readEnabledExternalSources(signal, enabled)
  }

  private async readEnabledExternalSources(
    signal: AbortSignal,
    enabled: Set<ExternalUsageSourceId>
  ): Promise<ExternalUsageByProvider> {
    await Promise.all(
      EXTERNAL_USAGE_SOURCES.map(async (source) => {
        if (!enabled.has(source.id)) {
          this.externalUsageSnapshots.delete(source.id)
          return
        }
        try {
          const snapshot = await source.fetch({ signal })
          if (signal.aborted) {
            return
          }
          if (snapshot) {
            this.externalUsageSnapshots.set(source.id, snapshot)
          } else {
            this.externalUsageSnapshots.delete(source.id)
          }
        } catch (error) {
          if (!signal.aborted) {
            console.warn(`[rate-limits] External usage source "${source.id}" failed:`, error)
          }
        }
      })
    )
    return this.getCachedExternalUsage()
  }

  /** Last successful figures of every enabled source, first source in registry order winning per provider. */
  protected getCachedExternalUsage(): ExternalUsageByProvider {
    const enabled = this.getEnabledExternalSourceIds()
    const byProvider: ExternalUsageByProvider = new Map()
    for (const source of EXTERNAL_USAGE_SOURCES) {
      const snapshot = enabled.has(source.id) ? this.externalUsageSnapshots.get(source.id) : null
      if (!snapshot) {
        continue
      }
      for (const [provider, usage] of Object.entries(snapshot.providers)) {
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Object.entries widens the Partial<Record<ExternalUsageProvider, ...>> keys to string.
        const providerId = provider as ExternalUsageProvider
        if (!usage || byProvider.has(providerId)) {
          continue
        }
        byProvider.set(providerId, {
          usage,
          sourceId: snapshot.sourceId,
          collectedAt: snapshot.collectedAt
        })
      }
    }
    return byProvider
  }

  protected mergeExternalUsage(
    own: ProviderRateLimits,
    external: ExternalUsageByProvider
  ): ProviderRateLimits {
    const collected = external.get(own.provider)
    if (!collected) {
      return own
    }
    return (
      mergeExternalProviderUsage(own, collected.usage, {
        sourceId: collected.sourceId,
        collectedAt: collected.collectedAt,
        provider: own.provider,
        readAt: Date.now()
      }) ?? own
    )
  }
}
