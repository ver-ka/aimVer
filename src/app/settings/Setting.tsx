import type { MouseEvent, ReactElement, ReactNode } from 'react';
import { tipHandlers, type TipPlace } from '../components/tips';
import { SETTING_HINTS, type SettingId } from './labels';

/** The id of a setting's hint, for the control's `aria-describedby` (a setting is on a page once). */
export const hintId = (id: SettingId): string => `hint-${id}`;

/** Where a setting's hint lives (in its info mark) and what it stays inside (the settings card). */
export const INFO_TIP: TipPlace = { tip: '.hint', within: '.panel' };
const shown = tipHandlers(INFO_TIP);
const INFO_HANDLERS = {
  ...shown,
  // in a label row a click would also toggle or focus the row's control
  onClick: (e: MouseEvent<HTMLElement>) => {
    e.preventDefault();
    shown.onClick(e);
  },
};

/**
 * A settings row (`.field`): its name with a small info mark beside it, then the control. The mark shows
 * the setting's hint, what it does for the player, on hover where a pointer hovers and on a click or tap
 * (a press elsewhere closes it: useTipClosers on the page). The mark is out of the tab order; the hint
 * describes the control (`aria-describedby={hintId(id)}`), never part of its name, so every control
 * carries its own `aria-label` and a screen reader reads the hint with it.
 */
export function Setting({ id, name, as: Tag = 'div', className, children }: { id: SettingId; name: string; as?: 'div' | 'label'; className?: string; children: ReactNode }): ReactElement {
  return (
    <Tag className={className ? `field ${className}` : 'field'} data-setting={id}>
      <span className="fname">
        {name}
        <span className="st-info" tabIndex={-1} data-testid={`info-${id}`} {...INFO_HANDLERS}>
          <span className="hint" id={hintId(id)} data-hint="">
            {SETTING_HINTS[id]}
          </span>
        </span>
      </span>
      {children}
    </Tag>
  );
}
