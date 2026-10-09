import { Pressable, StyleSheet, Text, View } from 'react-native'
import {
  DetailedUsageBars,
  getActiveProviderRateLimits,
  getHomeUsageProviders,
  getProviderDisplayName,
  getUsageBarState,
  isAccountProviderKey,
  UsageBar,
  UsageProviderIcon,
  useShowAllUsageProviders,
  type AccountsSnapshot
} from '../components/AccountUsage'
import { colors, radii, spacing } from '../theme/mobile-theme'
import type { HostProfile } from '../transport/types'

export function MobileHomeAccountUsageCards(props: {
  items: { host: HostProfile; snapshot: AccountsSnapshot }[]
  onOpen: (hostId: string) => void
}) {
  const [showAll] = useShowAllUsageProviders()
  if (props.items.length === 0) {
    return null
  }
  return (
    <>
      <Text style={styles.sectionHeading}>Account usage</Text>
      {props.items.map(({ host, snapshot }) => {
        const claudeActive =
          snapshot.claude.accounts.find(
            (account) => account.id === snapshot.claude.activeAccountId
          ) ?? null
        const codexActive =
          snapshot.codex.accounts.find(
            (account) => account.id === snapshot.codex.activeAccountId
          ) ?? null
        return (
          <Pressable
            key={host.id}
            style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
            onPress={() => props.onOpen(host.id)}
          >
            {props.items.length > 1 ? (
              <Text style={styles.hostLabel} numberOfLines={1}>
                {host.name}
              </Text>
            ) : null}
            {getHomeUsageProviders(snapshot, showAll).map((provider) => {
              const active =
                provider === 'claude' ? claudeActive : provider === 'codex' ? codexActive : null
              const limits = getActiveProviderRateLimits(snapshot, provider)
              const sessionBar = getUsageBarState(limits, 'session')
              const weeklyBar = getUsageBarState(limits, 'weekly')
              // Why: Claude/Codex always show the 5h/7d pair, as before; other providers
              // only show the windows they report (Cursor, for one, has no 5h window).
              const pairedBars = isAccountProviderKey(provider)
              const showSession = pairedBars || limits?.session != null
              const showWeekly = pairedBars || limits?.weekly != null
              return (
                <View key={provider} style={styles.row}>
                  <View style={styles.icon}>
                    <UsageProviderIcon provider={provider} size={18} />
                  </View>
                  <View style={styles.info}>
                    <Text style={styles.email} numberOfLines={1}>
                      {isAccountProviderKey(provider)
                        ? (active?.email ?? 'System default')
                        : getProviderDisplayName(provider)}
                    </Text>
                    {showSession || showWeekly ? (
                      <View style={styles.bars}>
                        {showSession ? (
                          <UsageBar
                            label="5h"
                            usedPercent={sessionBar.usedPercent}
                            unavailable={sessionBar.unavailable}
                            loading={sessionBar.loading}
                          />
                        ) : null}
                        {showWeekly ? (
                          <UsageBar
                            label="7d"
                            usedPercent={weeklyBar.usedPercent}
                            unavailable={weeklyBar.unavailable}
                            loading={weeklyBar.loading}
                          />
                        ) : null}
                      </View>
                    ) : null}
                    {showAll ? <DetailedUsageBars limits={limits} now={null} /> : null}
                  </View>
                </View>
              )
            })}
          </Pressable>
        )
      })}
    </>
  )
}

const styles = StyleSheet.create({
  sectionHeading: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginTop: spacing.xl,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.xs
  },
  card: {
    backgroundColor: colors.bgPanel,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    borderRadius: radii.card,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    gap: spacing.sm,
    marginBottom: spacing.sm
  },
  cardPressed: { backgroundColor: colors.bgRaised },
  hostLabel: {
    fontSize: 11,
    color: colors.textMuted,
    fontWeight: '500',
    textTransform: 'uppercase',
    letterSpacing: 0.4
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm + 2 },
  icon: {
    width: 32,
    height: 32,
    borderRadius: 9,
    backgroundColor: colors.bgRaised,
    alignItems: 'center',
    justifyContent: 'center'
  },
  info: { flex: 1, minWidth: 0, gap: 2 },
  email: { fontSize: 13, fontWeight: '600', color: colors.textPrimary },
  bars: { flexDirection: 'row', gap: spacing.md, marginTop: 4 }
})
