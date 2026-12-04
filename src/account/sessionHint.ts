// A hint, kept in localStorage, that this browser had a session when it last read one. An inline
// script in the root layout reads it before the first paint and marks <html data-session>, so a page
// can hold room for what only a signed-in player sees (home's week strip) without a shift and without
// changing anything for a player who is signed out. Only a hint: the session read decides, and clears it.

/** localStorage key; '1' while the last session read found a player. */
export const SESSION_HINT_KEY = 'aimver.session';

/** The layout's inline script: marks <html data-session> when the hint is set. Never throws. */
export const SESSION_HINT_SCRIPT = `(function(){try{if(localStorage.getItem(${JSON.stringify(SESSION_HINT_KEY)})==="1")document.documentElement.setAttribute("data-session","")}catch(e){}})()`;

/** Stores the hint and marks or unmarks <html> to match; never throws. */
export function setSessionHint(on: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (on) localStorage.setItem(SESSION_HINT_KEY, '1');
    else localStorage.removeItem(SESSION_HINT_KEY);
  } catch {
    // Storage unavailable: the page simply holds no room.
  }
  document.documentElement.toggleAttribute('data-session', on);
}
