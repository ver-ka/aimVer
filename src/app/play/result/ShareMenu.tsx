'use client';

import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactElement } from 'react';
import { IconButton } from '../../components/Button';
import { ShareIcon } from '../../components/icons';
import { SocialGlyph } from '../../u/parts/icons';
import { COPIED_MS, canSystemShare, copyText, shareLineOf, shareMessage, systemShare, xIntentUrl, type ShareRun } from './share';

/** The menu's size, a little over (ui.css `.share-pop`), for choosing the side it opens to. */
const MENU_H = 170;
const MENU_W = 170;

type Copied = 'discord' | 'copy' | null;

/**
 * Share as an icon: a press opens a small menu of X (a prefilled post), Discord (copies the message
 * and link), Copy link, and More (the system sheet) where the device has one. The copy items read
 * Copied for COPIED_MS, then the menu closes and the icon has focus again. Escape, a press outside, or
 * a second press on the icon closes it. While it is open its keys stay inside it (the play page's R and
 * Tab do not reach the page). `openKey` also opens it with S. The message (`message`, else the run's
 * shareMessage) is only in the X link's target and in what is copied, never in the page's text.
 * Styles: `.share-*` in ui.css.
 */
export function ShareMenu({ run, url, message: given, openKey = false }: { run: ShareRun; url: string; message?: string; openKey?: boolean }): ReactElement {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<Copied>(null);
  const [placement, setPlacement] = useState('');
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(false);
  const openRef = useRef(false);

  const clearTimer = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  };

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      clearTimer();
    };
  }, []);

  /** Opens toward the side with room: down unless the menu would run off the bottom, rightward unless it would run off the right. */
  const show = useCallback(() => {
    const r = trigger.current?.getBoundingClientRect();
    if (r) setPlacement(`${window.innerHeight - r.bottom < MENU_H ? 'up' : 'down'} ${window.innerWidth - r.left < MENU_W ? 'end' : 'start'}`);
    setOpen(true);
  }, []);

  const close = useCallback((refocus: boolean) => {
    clearTimer();
    setCopied(null);
    setOpen(false);
    if (refocus) trigger.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    wrap.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    // A press outside closes it and leaves the icon unfocused (the menu item had focus, which goes to what was pressed).
    const onPress = (e: PointerEvent) => {
      if (wrap.current?.contains(e.target as Node)) return;
      close(false);
      trigger.current?.blur();
    };
    // On the document, so the play page's own listener (on the window) never sees the key.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      close(true);
    };
    document.addEventListener('pointerdown', onPress);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPress);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, close]);

  useEffect(() => {
    if (!openKey || open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'KeyS' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as Element | null;
      if (t?.closest?.('input, textarea, select, [contenteditable]')) return;
      e.preventDefault();
      show();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openKey, open, show]);

  const message = given ?? shareMessage(run);

  const copy = (which: Exclude<Copied, null>, text: string) => {
    void copyText(text, navigator).then((outcome) => {
      // A copy that lands after the view has gone, or the menu was closed, changes nothing.
      if (outcome !== 'done' || !alive.current || !openRef.current) return;
      clearTimer();
      setCopied(which);
      timer.current = setTimeout(() => {
        timer.current = null;
        close(true);
      }, COPIED_MS);
    });
  };

  const onMenuKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!open) return;
    if (['Tab', 'ArrowUp', 'ArrowDown', 'Enter', ' '].includes(e.key)) e.stopPropagation();
    if (e.key === 'Tab') {
      e.preventDefault();
      close(true);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const items = [...(wrap.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
      const at = items.indexOf(document.activeElement as HTMLElement);
      const next = e.key === 'ArrowDown' ? (at + 1) % items.length : (at <= 0 ? items.length : at) - 1;
      items[next]?.focus();
    }
  };

  return (
    <div className="share-wrap" ref={wrap} onKeyDown={onMenuKey}>
      <IconButton
        ref={trigger}
        label="share"
        icon={<ShareIcon size={18} />}
        className="share-btn"
        data-testid="result-share"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          if (!open) return show();
          // A second press closes it, and the press focused the icon: leave it, so R and Esc work at once.
          close(false);
          trigger.current?.blur();
        }}
      />
      {open && (
        <div className={`share-pop ${placement}`} role="menu" aria-label="share" data-testid="share-menu">
          <a
            className="share-item"
            role="menuitem"
            data-testid="share-x"
            href={xIntentUrl(message, url)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => close(false)}
          >
            <SocialGlyph platform="x" />X
          </a>
          <button type="button" className="share-item" role="menuitem" data-testid="share-discord" onClick={() => copy('discord', shareLineOf(message, url))}>
            <SocialGlyph platform="discord" />
            {copied === 'discord' ? 'copied' : 'Discord'}
          </button>
          <button type="button" className="share-item" role="menuitem" data-testid="share-copy" onClick={() => copy('copy', url)}>
            <ShareLinkGlyph />
            {copied === 'copy' ? 'copied' : 'copy link'}
          </button>
          {canSystemShare(navigator) && (
            <button
              type="button"
              className="share-item"
              role="menuitem"
              data-testid="share-more"
              onClick={() => {
                void systemShare(message, url, navigator).then((outcome) => {
                  if (outcome === 'done' && alive.current) close(true);
                });
              }}
            >
              <SocialGlyph platform="website" />
              more
            </button>
          )}
        </div>
      )}
      <span className="sr-only" role="status">
        {copied !== null ? 'copied' : ''}
      </span>
    </div>
  );
}

/** Two linked rings, in the socials' outline style. */
function ShareLinkGlyph(): ReactElement {
  return (
    <svg className="pf-glyph" width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
    </svg>
  );
}
