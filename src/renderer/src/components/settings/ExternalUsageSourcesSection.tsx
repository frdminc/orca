import { translate } from '@/i18n/i18n'
import type { GlobalSettings } from '../../../../shared/global-settings-types'
import { useAppStore } from '../../store'
import { Label } from '../ui/label'
import { Switch } from '../ui/switch'
import { getAccountsExternalUsageSourcesSearchEntries } from './accounts-search'
import { SearchableSetting } from './SearchableSetting'

type ExternalUsageSourcesSectionProps = {
  settings: Pick<GlobalSettings, 'aiuseUsageSourceEnabled'>
  updateSettings: (updates: Partial<GlobalSettings>) => void
}

export function ExternalUsageSourcesSection({
  settings,
  updateSettings
}: ExternalUsageSourcesSectionProps): React.JSX.Element {
  const recordFeatureInteraction = useAppStore((s) => s.recordFeatureInteraction)
  const [searchEntry] = getAccountsExternalUsageSourcesSearchEntries()
  const aiuseLabel = translate(
    'auto.components.settings.ExternalUsageSourcesSection.be44459337',
    'aiuse'
  )

  return (
    <section id="accounts-external-usage-sources" className="space-y-4 scroll-mt-6">
      <div className="space-y-1">
        <h3 className="text-sm font-semibold">
          {translate(
            'auto.components.settings.ExternalUsageSourcesSection.5a9efc608a',
            'External usage sources'
          )}
        </h3>
        <p className="text-xs text-muted-foreground">
          {translate(
            'auto.components.settings.ExternalUsageSourcesSection.bed9f8f4e5',
            "Read account quota from other tools on this machine. Orca's own readings take precedence; a source only fills in what Orca cannot see."
          )}
        </p>
      </div>

      <SearchableSetting {...searchEntry} className="flex items-center justify-between gap-4 py-2">
        <div className="space-y-0.5">
          <Label>{aiuseLabel}</Label>
          <p className="text-xs text-muted-foreground">
            {translate(
              'auto.components.settings.ExternalUsageSourcesSection.9d1e22da66',
              "Reads aiuse's snapshot cache (~/.cache/aiuse/snapshots/latest.json) and asks `aiuse sample` to refresh it when stale. Off by default."
            )}
          </p>
        </div>
        <Switch
          aria-label={translate(
            'auto.components.settings.ExternalUsageSourcesSection.24ee518397',
            'Read usage from aiuse'
          )}
          checked={settings.aiuseUsageSourceEnabled}
          onCheckedChange={(checked) => {
            recordFeatureInteraction('usage-tracking')
            updateSettings({ aiuseUsageSourceEnabled: checked })
          }}
        />
      </SearchableSetting>

      <p className="text-xs text-muted-foreground">
        {translate(
          'auto.components.settings.ExternalUsageSourcesSection.34dc11cc50',
          'Add a source: docs/reference/external-usage-sources.md'
        )}
      </p>
    </section>
  )
}
