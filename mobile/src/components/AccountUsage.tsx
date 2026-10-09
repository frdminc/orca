import { useCallback, useRef, useState } from 'react'
import { View, Text, StyleSheet, ActivityIndicator } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { colors, spacing, typography } from '../theme/mobile-theme'
import { styles as accountsStyles } from '../accounts/mobile-accounts-screen-styles'
import {
  loadShowAllUsageProvidersEnabled,
  saveShowAllUsageProvidersEnabled
} from '../storage/preferences'
import { ClaudeIcon, OpenAIIcon } from './AgentIcons'
import {
  getDetailedUsageWindows,
  getExternalSourceCaption,
  getProviderDisplayName,
  getUsageBarState,
  getWindowResetLabel,
  type ProviderKey,
  type ProviderRateLimits
} from './account-usage-state'

// Pure types and selectors live in account-usage-state.ts (no RN imports) so
// they are unit-testable; re-exported here so existing import sites are stable.
export type {
  RateLimitWindow,
  ProviderRateLimits,
  InactiveAccountUsage,
  ClaudeAccountSummary,
  CodexAccountSummary,
  AccountsSnapshot,
  AccountProviderKey,
  DetailedUsageWindow,
  ProviderKey,
  UsageBarState,
  UsageWindowKey
} from './account-usage-state'
export {
  decodeAccountsSnapshot,
  getActiveProviderRateLimits,
  getAdditionalUsageProviders,
  getDetailedUsageWindows,
  getExternalSourceCaption,
  getHomeUsageProviders,
  getInactiveProviderUsage,
  getProviderDisplayName,
  getUsageBarState,
  getWindowResetLabel,
  hasActiveProviderUsage,
  hasAnyRenderableUsage,
  hasRenderableUsage,
  isAccountProviderKey,
  isUsageProviderShown
} from './account-usage-state'

// Why: a text badge rather than MobileAgentIcon, whose SVG and bundled-PNG
// imports would load into every screen and test that renders usage bars.
export function UsageProviderIcon({ provider, size }: { provider: ProviderKey; size: number }) {
  if (provider === 'claude') {
    return <ClaudeIcon size={size} />
  }
  if (provider === 'codex') {
    return <OpenAIIcon size={size} color={colors.textPrimary} />
  }
  return (
    <Text
      style={[styles.providerLetter, { fontSize: Math.round(size * 0.8), lineHeight: size }]}
      accessibilityElementsHidden
    >
      {getProviderDisplayName(provider).charAt(0)}
    </Text>
  )
}

/**
 * The "Show all providers" preference, re-read on focus so a change made in
 * Settings applies when the user returns. Off until the stored value loads.
 */
export function useShowAllUsageProviders(): [boolean, (enabled: boolean) => void] {
  const [enabled, setEnabled] = useState(false)
  // Why: a toggle made before the focus read resolves must win over that older read.
  const revisionRef = useRef(0)
  useFocusEffect(
    useCallback(() => {
      let active = true
      const revision = revisionRef.current
      void loadShowAllUsageProvidersEnabled().then((value) => {
        if (active && revisionRef.current === revision) {
          setEnabled(value)
        }
      })
      return () => {
        active = false
      }
    }, [])
  )
  const update = useCallback((next: boolean) => {
    revisionRef.current += 1
    setEnabled(next)
    void saveShowAllUsageProvidersEnabled(next)
  }, [])
  return [enabled, update]
}

/**
 * Fable weekly, monthly and bucket bars, one per row, plus the external-source
 * caption. A null `now` omits reset countdowns, as the Home card does.
 */
export function DetailedUsageBars({
  limits,
  now
}: {
  limits: ProviderRateLimits | null
  now: number | null
}) {
  const windows = getDetailedUsageWindows(limits, now)
  const caption = getExternalSourceCaption(limits)
  if (windows.length === 0 && !caption) {
    return null
  }
  return (
    <View style={styles.detailedBars}>
      {windows.map((window) => (
        <UsageBar
          key={window.key}
          label={window.label}
          usedPercent={window.usedPercent}
          unavailable={false}
          resetText={window.resetLabel}
        />
      ))}
      {caption ? (
        <Text style={styles.sourceCaption} numberOfLines={1}>
          {caption}
        </Text>
      ) : null}
    </View>
  )
}

/**
 * Accounts-screen section for a provider without Orca-managed accounts: nothing
 * to switch, so it shows the windows the host reported and any fetch error.
 */
export function UsageOnlyProviderSection({
  provider,
  usage,
  now
}: {
  provider: ProviderKey
  usage: ProviderRateLimits | null
  now: number
}) {
  const sessionBar = getUsageBarState(usage, 'session')
  const weeklyBar = getUsageBarState(usage, 'weekly')
  return (
    <View style={accountsStyles.section}>
      <View style={accountsStyles.sectionHeader}>
        <UsageProviderIcon provider={provider} size={14} />
        <Text style={accountsStyles.sectionHeading}>{getProviderDisplayName(provider)}</Text>
      </View>
      <View style={accountsStyles.card}>
        <View style={accountsStyles.row}>
          <View style={accountsStyles.rowMain}>
            <Text style={accountsStyles.rowTitle} numberOfLines={1}>
              {usage?.planType ? `Usage · ${usage.planType}` : 'Usage'}
            </Text>
            {usage?.session != null || usage?.weekly != null ? (
              <View style={accountsStyles.usageRow}>
                {usage?.session != null ? (
                  <UsageBar
                    label="5h"
                    usedPercent={sessionBar.usedPercent}
                    unavailable={sessionBar.unavailable}
                    loading={sessionBar.loading}
                    resetText={getWindowResetLabel(usage, 'session', now)}
                  />
                ) : null}
                {usage?.weekly != null ? (
                  <UsageBar
                    label="7d"
                    usedPercent={weeklyBar.usedPercent}
                    unavailable={weeklyBar.unavailable}
                    loading={weeklyBar.loading}
                    resetText={getWindowResetLabel(usage, 'weekly', now)}
                  />
                ) : null}
              </View>
            ) : null}
            <DetailedUsageBars limits={usage} now={now} />
            {usage?.error ? (
              <Text style={accountsStyles.errorText} numberOfLines={2}>
                {usage.error}
              </Text>
            ) : null}
          </View>
        </View>
      </View>
    </View>
  )
}

// Why: matches desktop StatusBar — bars show percent used (consumption), same
// as Claude/Codex harness meters. Fresh account is empty/green; depleted is
// full/red.
export function UsageBar({
  label,
  usedPercent,
  unavailable,
  loading,
  resetText
}: {
  label: string
  usedPercent: number | null
  unavailable: boolean
  loading?: boolean
  resetText?: string | null
}) {
  // Why: round then clamp so bar width, color, and label share one value (desktop parity).
  const used = usedPercent == null ? null : Math.max(0, Math.min(100, Math.round(usedPercent)))
  // Why: "5h"/"7d" keep their fixed column; window and bucket names need room to read.
  const wideLabel = label.length > 3
  // Why: same consumption bands as desktop barColor (green <60, amber <80, red ≥80).
  const barColor =
    used == null
      ? colors.textMuted
      : used >= 80
        ? colors.statusRed
        : used >= 60
          ? colors.statusAmber
          : colors.statusGreen
  return (
    <View style={styles.usageBarColumn}>
      <View style={styles.usageBar}>
        <Text style={wideLabel ? styles.usageLabelWide : styles.usageLabel} numberOfLines={1}>
          {label}
        </Text>
        <View style={styles.usageTrack}>
          <View
            style={[
              styles.usageFill,
              {
                width: `${used ?? 0}%`,
                backgroundColor: unavailable ? colors.textMuted : barColor
              }
            ]}
          />
        </View>
        {loading ? (
          <ActivityIndicator
            size="small"
            color={colors.textSecondary}
            style={styles.usageSpinner}
          />
        ) : (
          <Text style={styles.usageValue}>{unavailable || used == null ? '—' : `${used}%`}</Text>
        )}
      </View>
      {resetText ? (
        <Text
          style={wideLabel ? styles.usageResetTextWide : styles.usageResetText}
          numberOfLines={1}
        >
          {resetText}
        </Text>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  usageBarColumn: {
    flex: 1,
    gap: 2
  },
  usageBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs
  },
  usageLabel: {
    fontSize: typography.metaSize,
    color: colors.textMuted,
    width: 22
  },
  usageLabelWide: {
    fontSize: typography.metaSize,
    color: colors.textMuted,
    maxWidth: '45%'
  },
  usageTrack: {
    flex: 1,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.bgRaised,
    overflow: 'hidden'
  },
  usageFill: {
    height: '100%',
    borderRadius: 3
  },
  usageValue: {
    fontSize: typography.metaSize,
    color: colors.textSecondary,
    width: 36,
    textAlign: 'right'
  },
  usageSpinner: {
    width: 36
  },
  // Why: indented past the window label so the countdown aligns with the
  // start of the track above it.
  usageResetText: {
    fontSize: typography.metaSize,
    color: colors.textMuted,
    marginLeft: 22 + spacing.xs
  },
  usageResetTextWide: {
    fontSize: typography.metaSize,
    color: colors.textMuted
  },
  providerLetter: {
    fontWeight: '700',
    color: colors.textPrimary,
    textAlign: 'center'
  },
  detailedBars: {
    gap: spacing.xs,
    marginTop: spacing.xs
  },
  sourceCaption: {
    fontSize: typography.metaSize,
    color: colors.textMuted
  }
})
