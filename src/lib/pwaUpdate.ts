const MIN_AUTO_CHECK_INTERVAL_MS = 15_000;

let initialized = false;
let lastCheckAt = 0;

export type PwaUpdateCheckResult = 'updated' | 'up-to-date' | 'offline' | 'unsupported';

async function getActiveRegistration(): Promise<ServiceWorkerRegistration | undefined> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return undefined;
  }
  return (
    (await navigator.serviceWorker.getRegistration('/')) ??
    (await navigator.serviceWorker.getRegistration())
  );
}

export async function checkForPwaUpdate(force = false): Promise<PwaUpdateCheckResult> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return 'unsupported';
  }
  if (!navigator.onLine) {
    return 'offline';
  }

  const now = Date.now();
  if (!force && now - lastCheckAt < MIN_AUTO_CHECK_INTERVAL_MS) {
    return 'up-to-date';
  }
  lastCheckAt = now;

  try {
    const reg = await getActiveRegistration();
    if (!reg) return 'unsupported';

    await reg.update();

    if (reg.waiting) {
      reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      return 'updated';
    }

    if (reg.installing) {
      return 'updated';
    }

    return 'up-to-date';
  } catch {
    return 'up-to-date';
  }
}

export async function forceRefreshPwaShell(): Promise<'reloading' | 'offline'> {
  if (typeof window === 'undefined') return 'offline';
  if (!navigator.onLine) return 'offline';

  try {
    const reg = await getActiveRegistration();
    if (reg) {
      await reg.update().catch(() => undefined);
      if (reg.waiting) {
        reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      }
    }

    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    }
  } catch {
    // Proceed to reload even if cache cleanup partially fails.
  }

  window.location.reload();
  return 'reloading';
}

export function initPwaAutoUpdate(): void {
  if (initialized || typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return;
  }
  initialized = true;

  let hadController = Boolean(navigator.serviceWorker.controller);
  let reloading = false;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) {
      hadController = true;
      return;
    }
    if (reloading) return;
    reloading = true;
    window.location.reload();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void checkForPwaUpdate(false);
    }
  });

  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      void checkForPwaUpdate(false);
    }
  });

  window.addEventListener('online', () => {
    void checkForPwaUpdate(false);
  });

  window.setTimeout(() => {
    void checkForPwaUpdate(false);
  }, 2000);
}
