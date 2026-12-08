import type { ReactElement, ReactNode } from 'react';
import { SETTING_HINTS, type SettingId } from './labels';

/**
 * A settings row (`.field`): its name with one muted line under it saying what the setting does for the
 * player, then the control. A row that wraps one input is a `label`, so its name is the input's.
 */
export function Setting({ id, name, as: Tag = 'div', className, children }: { id: SettingId; name: string; as?: 'div' | 'label'; className?: string; children: ReactNode }): ReactElement {
  return (
    <Tag className={className ? `field ${className}` : 'field'} data-setting={id}>
      <span className="fname">
        {name}
        <span className="hint" data-hint="">
          {SETTING_HINTS[id]}
        </span>
      </span>
      {children}
    </Tag>
  );
}
