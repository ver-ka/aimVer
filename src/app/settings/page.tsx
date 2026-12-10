'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useSettings } from '../components/useSettings';
import { SETTINGS_TABS, settingsTab, type SettingsTab } from './logic';
import { CrosshairSection } from './sections/Crosshair';
import { DisplaySection } from './sections/Display';
import { GeneralSection } from './sections/General';
import { SensSection } from './sections/Sens';
import { SoundSection } from './sections/Sound';
import { DASH } from '../components/dash';
import { useTipClosers } from '../components/tips';
import { TAB_LABEL } from './labels';
import { INFO_TIP } from './Setting';

// `?tab=sens` (settingsHref) opens a tab (the old `?tab=mouse` opens sens); the query is read on the client only, so the prerendered
// page shows the general tab until it is known.

export default function SettingsPage() {
  return (
    <Suspense fallback={<SettingsTabs initial="general" />}>
      <SettingsFromLink />
    </Suspense>
  );
}

function SettingsFromLink() {
  const tab = settingsTab(useSearchParams().get('tab'));
  // Keyed, so following another tab link from the page itself opens that tab.
  return <SettingsTabs key={tab} initial={tab} />;
}

function SettingsTabs({ initial }: { initial: SettingsTab }) {
  const s = useSettings();
  const [section, setSection] = useState<SettingsTab>(initial);
  // a press elsewhere closes a setting's hint; a resize places the one showing
  useTipClosers('.st-info', INFO_TIP);
  return (
    <main className="page st">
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
    </main>
  );
}
