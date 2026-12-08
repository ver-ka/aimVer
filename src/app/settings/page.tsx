'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useSettings } from '../components/useSettings';
import { SETTINGS_TABS, settingsTab, type SettingsTab } from './logic';
import { CrosshairSection } from './sections/Crosshair';
import { DisplaySection } from './sections/Display';
import { GeneralSection } from './sections/General';
import { MouseSection } from './sections/Mouse';
import { SensSection } from './sections/Sens';
import { SoundSection } from './sections/Sound';
import { DASH } from '../components/dash';
import { TAB_LABEL } from './labels';

// `?tab=mouse` (settingsHref) opens a tab; the query is read on the client only, so the prerendered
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
      ) : section === 'mouse' ? (
        <MouseSection s={s} />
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
