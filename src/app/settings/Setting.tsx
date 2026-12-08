import type { ReactElement, ReactNode } from 'react';
import { SETTING_HINTS, type SettingId } from './labels';

/** The id of a setting's hint, for the control's `aria-describedby` (a setting is on a page once). */
export const hintId = (id: SettingId): string => `hint-${id}`;

/**
 * A settings row (`.field`): its name with one muted line under it saying what the setting does for the
 * player, then the control. The hint describes the control (`aria-describedby={hintId(id)}`); it is never
 * part of its name, so every control carries its own `aria-label`.
 */
export function Setting({ id, name, as: Tag = 'div', className, children }: { id: SettingId; name: string; as?: 'div' | 'label'; className?: string; children: ReactNode }): ReactElement {
  return (
    <Tag className={className ? `field ${className}` : 'field'} data-setting={id}>
      <span className="fname">
        {name}
        <span className="hint" id={hintId(id)} data-hint="">
          {SETTING_HINTS[id]}
        </span>
      </span>
      {children}
    </Tag>
  );
}
