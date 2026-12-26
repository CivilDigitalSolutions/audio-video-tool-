import { useSyncExternalStore } from 'react';

// Hand-written rather than using the plugin's helper, which reloads every open tab when one of
// them accepts an update. That could throw away an analysis running in another tab.
let waiting: ServiceWorker | null = null;
let accepted = false;
const listeners = new Set<() => void>();

const setWaiting = (worker: ServiceWorker | null) => {
  waiting = worker;
  for (const listener of listeners) listener();
};

export async function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return;
  const base = import.meta.env.BASE_URL;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (accepted) location.reload();
  });
  try {
    const registration = await navigator.serviceWorker.register(`${base}sw.js`, { scope: base });
    const watch = (worker: ServiceWorker | null) =>
      worker?.addEventListener('statechange', () => {
        // With no controller this is the first install, not an update.
        if (worker.state === 'installed' && navigator.serviceWorker.controller) setWaiting(worker);
        if (worker.state === 'activated' && waiting === worker) setWaiting(null);
      });
    if (registration.waiting && navigator.serviceWorker.controller) setWaiting(registration.waiting);
    watch(registration.installing);
    registration.addEventListener('updatefound', () => watch(registration.installing));
    // An installed app can stay open for days, so check again when it comes back into view.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') registration.update().catch(() => {});
    });
  } catch (error) {
    console.warn('Offline use is not available', error);
  }
}

export function useUpdateReady(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => waiting !== null,
  );
}

export function applyUpdate() {
  accepted = true;
  waiting?.postMessage({ type: 'SKIP_WAITING' });
}
