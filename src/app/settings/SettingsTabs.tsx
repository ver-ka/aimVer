'use client';

import { useState, type ReactElement } from 'react';
import { useSettings } from '../components/useSettings';
import { SETTINGS_TABS, type SettingsTab } from './logic';
import { CrosshairSection } from './sections/Crosshair';
import { DisplaySection } from './sections/Display';
import { GeneralSection } from './sections/General';
import { SensSection } from './sections/Sens';
import { SoundSection } from './sections/Sound';
import { DASH } from '../components/dash';
import { useTipClosers } from '../components/tips';
import { TAB_LABEL } from './labels';
import { INFO_TIP } from './Setting';

/**
 * The settings: a row of tabs over the open tab's section. The settings page shows it as the page
 * (`main.page`); the play page's pause panel (PauseSettings) shows it inside its own card (`embedded`).
 */
export function SettingsTabs({ initial, embedded = false }: { initial: SettingsTab; embedded?: boolean }): ReactElement {
  const s = useSettings();
  const Wrap = embedded ? 'div' : 'main';
  const [section, setSection] = useState<SettingsTab>(initial);
  // a press elsewhere closes a setting's hint; a resize places the one showing
  useTipClosers('.st-info', INFO_TIP);
  return (
    <Wrap className={embedded ? 'st st-embedded' : 'page st'}>
      <div className="tabs" role="tablist">
        {SETTINGS_TABS.map((name) => (
          <button key={name} type="button" role="tab" aria-selected={section === name} className={section === name ? 'on' : undefined} onClick={() => setSection(name)}>
            {TAB_LABEL[name]}
          </button>
        ))}
      </div>
      {s === null ? (
        <div className="panel">{DASH}</div>
      ) : section === 'general' ? (
        <GeneralSection s={s} />
      ) : section === 'sens' ? (
        <SensSection s={s} />
      ) : section === 'crosshair' ? (
        <CrosshairSection s={s} />
      ) : section === 'display' ? (
        <DisplaySection s={s} />
      ) : (
        <SoundSection s={s} />
      )}
    </Wrap>
  );
}
