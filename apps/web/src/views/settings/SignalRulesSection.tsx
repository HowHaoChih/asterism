import type { AppConfig } from "@asterism/core";
import type { Translator } from "./types";
import { SettingsGroup, SettingsRow, Switch } from "./controls";

interface SignalRulesSectionProps {
  tr: Translator;
  config: AppConfig;
  onUpdateConfig: (updater: (cfg: AppConfig) => AppConfig) => void;
}

export function SignalRulesSection({ tr, config, onUpdateConfig }: SignalRulesSectionProps) {
  return (
    <SettingsGroup title={tr("settings.gems.title")} desc={tr("settings.gems.desc")}>
      <SettingsRow
        label={tr("settings.gems.minStarsLabel")}
        htmlFor="settings-gems-min-stars"
        control="fit"
      >
        <div className="flex justify-end">
          <input
            id="settings-gems-min-stars"
            type="number"
            min={0}
            max={1000}
            value={config.gems.minStars}
            onChange={(e) =>
              onUpdateConfig((c) => ({
                ...c,
                gems: { ...c.gems, minStars: Math.max(0, Number(e.target.value) || 0) },
              }))
            }
            className="field-input tabular h-8 w-32 py-0 text-right"
          />
        </div>
      </SettingsRow>
      <SettingsRow label={tr("settings.gems.excludePersonal")} htmlFor="settings-gems-excludePersonal" control="switch">
        <Switch
          id="settings-gems-excludePersonal"
          checked={config.gems.excludePersonal}
          onChange={(e) =>
            onUpdateConfig((c) => ({ ...c, gems: { ...c.gems, excludePersonal: e.target.checked } }))
          }
        />
      </SettingsRow>
      <SettingsRow label={tr("settings.gems.excludeOwnOrgs")} htmlFor="settings-gems-excludeOwnOrgs" control="switch">
        <Switch
          id="settings-gems-excludeOwnOrgs"
          checked={config.gems.excludeOwnOrgs}
          onChange={(e) =>
            onUpdateConfig((c) => ({ ...c, gems: { ...c.gems, excludeOwnOrgs: e.target.checked } }))
          }
        />
      </SettingsRow>
      <SettingsRow label={tr("settings.gems.excludeCuratedLists")} htmlFor="settings-gems-excludeCuratedLists" control="switch">
        <Switch
          id="settings-gems-excludeCuratedLists"
          checked={config.gems.excludeCuratedLists ?? true}
          onChange={(e) =>
            onUpdateConfig((c) => ({ ...c, gems: { ...c.gems, excludeCuratedLists: e.target.checked } }))
          }
        />
      </SettingsRow>
      <SettingsRow label={tr("settings.gems.excludeImpractical")} htmlFor="settings-gems-excludeImpractical" control="switch">
        <Switch
          id="settings-gems-excludeImpractical"
          checked={config.gems.excludeImpractical ?? true}
          onChange={(e) =>
            onUpdateConfig((c) => ({ ...c, gems: { ...c.gems, excludeImpractical: e.target.checked } }))
          }
        />
      </SettingsRow>
    </SettingsGroup>
  );
}
