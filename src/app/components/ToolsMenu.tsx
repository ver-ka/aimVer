'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { TOOL_LINKS, navActive, toolsActive } from './chrome';

/** The navbar's `tools` button and its menu of the five tools. Opens and closes as the account menu does. */
export function ToolsMenu({ path }: { path: string }) {
  // Open on the page it was opened on: following a link closes it.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === path;
  const box = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpenOn(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpenOn(null);
      button.current?.focus();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <span
      className="tools-nav"
      ref={box}
      onBlur={(e) => {
        // Focus moved on past the menu: close. A click that focuses nothing leaves no target.
        const to = e.relatedTarget;
        if (open && to !== null && !e.currentTarget.contains(to)) setOpenOn(null);
      }}
    >
      <button
        ref={button}
        type="button"
        className={toolsActive(path) ? 'tools-btn on' : 'tools-btn'}
        data-testid="tools-menu-button"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpenOn(open ? null : path)}
      >
        tools
      </button>
      {open && (
        <span className="ac-menu tools-menu" id={menuId} data-testid="tools-menu">
          {TOOL_LINKS.map((l) => (
            <Link key={l.href} href={l.href} className={navActive(path, l.href) ? 'on' : undefined} aria-current={navActive(path, l.href) ? 'page' : undefined} onClick={() => setOpenOn(null)}>
              {l.label}
            </Link>
          ))}
        </span>
      )}
    </span>
  );
}
