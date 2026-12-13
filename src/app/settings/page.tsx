'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { settingsTab } from './logic';
import { SettingsTabs } from './SettingsTabs';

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
