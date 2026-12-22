const RELOAD_KEY = 'mingo_chunk_reload_at';
const RELOAD_COOLDOWN_MS = 15000;

const CHUNK_ERROR_RE = /error loading dynamically imported module|Failed to fetch dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk \d+ failed/i;

export function isChunkLoadError(err) {
  const msg = typeof err === 'string' ? err : `${err?.name || ''} ${err?.message || ''} ${err?.toString?.() || ''}`;
  return CHUNK_ERROR_RE.test(msg);
}

export function clearAppCachesAndReload(force = false) {
  try {
    if (!force) {
      const lastRaw = sessionStorage.getItem(RELOAD_KEY);
      const lastTs = lastRaw ? Number(lastRaw) : 0;
      if (lastTs && Date.now() - lastTs < RELOAD_COOLDOWN_MS) {
        return false;
      }
    }
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    if (!force) return false;
  }

  (async () => {
    try {
      if (typeof caches !== 'undefined' && caches.keys) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
    } catch {
      // Ignore cache cleanup errors and proceed with reload
    }

    try {
      if (typeof navigator !== 'undefined' && navigator.serviceWorker?.getRegistrations) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((reg) => reg.unregister()));
      }
    } catch {
      // Ignore service worker unregister errors and proceed with reload
    }

    window.location.reload();
  })();

  return true;
}
