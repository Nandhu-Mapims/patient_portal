import { lazy } from 'react';

// Code-split parts of the app (the PDF viewer) have content-hashed file names. After a new version is
// deployed, a tab opened earlier still asks for the old file, which no longer exists. Reload once to
// pick up the new version; if that already happened in the last minute, let the error show instead
// of reloading in a loop.
const KEY = 'aph-reloaded-for-update';

export function lazyWithReload(load) {
  return lazy(() =>
    load().catch((err) => {
      let last = 0;
      try { last = Number(sessionStorage.getItem(KEY)) || 0; } catch { /* storage blocked */ }
      if (Date.now() - last > 60 * 1000) {
        try { sessionStorage.setItem(KEY, String(Date.now())); } catch { /* storage blocked */ }
        window.location.reload();
        return new Promise(() => {}); // the page is reloading
      }
      throw err;
    }),
  );
}
