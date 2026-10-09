import { aiuseUsageSource } from './aiuse/aiuse-usage-source'
import type { ExternalUsageSource, ExternalUsageSourceId } from './external-usage-source'

/** Every external usage source Orca can read; order is display order. */
export const EXTERNAL_USAGE_SOURCES: readonly ExternalUsageSource[] = [aiuseUsageSource]

export function getExternalUsageSource(id: ExternalUsageSourceId): ExternalUsageSource {
  const source = EXTERNAL_USAGE_SOURCES.find((candidate) => candidate.id === id)
  if (!source) {
    throw new Error(`Unknown external usage source: ${id}`)
  }
  return source
}
