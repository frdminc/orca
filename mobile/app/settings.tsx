import { Linking, StyleSheet, Switch, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import SettingsMenuScreen from '../src/settings/settings-menu-screen'
import { PendingCredentialCleanupCard } from '../src/settings/pending-credential-cleanup-card'
import { useShowAllUsageProviders } from '../src/components/AccountUsage'
import { colors, radii, spacing, typography } from '../src/theme/mobile-theme'

export default function NativeSettingsRoute() {
  const router = useRouter()
  return (
    <SettingsMenuScreen
      push={(route) => router.push(route)}
      openExternal={(url) => Linking.openURL(url)}
    >
      <ShowAllUsageProvidersSetting />
      <PendingCredentialCleanupCard />
    </SettingsMenuScreen>
  )
}

// Why: lives in the native route, not SettingsMenuScreen, because the stored
// preference is native-only and both screens it affects are native routes.
function ShowAllUsageProvidersSetting() {
  const [enabled, setEnabled] = useShowAllUsageProviders()
  return (
    <View style={styles.section}>
      <View style={styles.row}>
        <View style={styles.rowContent}>
          <Text style={styles.rowLabel}>Show all usage providers</Text>
          <Text style={styles.rowSublabel}>
            Accounts and Home list every provider the desktop tracks, not only Claude and Codex.
          </Text>
        </View>
        <Switch
          accessibilityLabel="Show all usage providers"
          value={enabled}
          onValueChange={setEnabled}
          trackColor={{ false: colors.bgRaised, true: colors.textSecondary }}
          thumbColor={colors.textPrimary}
        />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  section: {
    backgroundColor: colors.bgPanel,
    borderRadius: radii.card,
    overflow: 'hidden',
    marginTop: spacing.md
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm + 2,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md + 2
  },
  rowContent: {
    flex: 1
  },
  rowLabel: {
    fontSize: typography.bodySize,
    fontWeight: '500',
    color: colors.textPrimary
  },
  rowSublabel: {
    fontSize: typography.bodySize - 2,
    color: colors.textSecondary,
    marginTop: 2
  }
})
