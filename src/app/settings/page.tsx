'use client';

import { useState } from 'react';
import { useSettings } from '../components/useSettings';
import { CrosshairSection } from './sections/Crosshair';
import { DisplaySection } from './sections/Display';
import { MouseSection } from './sections/Mouse';
import { SensSection } from './sections/Sens';
import { SoundSection } from './sections/Sound';

const SECTIONS = ['sens', 'mouse', 'crosshair', 'display', 'sound'] as const;
type Section = (typeof SECTIONS)[number];

export default function SettingsPage() {
  const s = useSettings();
  const [section, setSection] = useState<Section>('sens');
  return (
    <main className="page">
      <div className="tabs" role="tablist">
        {SECTIONS.map((name) => (
          <button key={name} type="button" role="tab" aria-selected={section === name} className={section === name ? 'on' : undefined} onClick={() => setSection(name)}>
            {name}
          </button>
        ))}
      </div>
      {s === null ? (
        <div className="panel">–</div>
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
