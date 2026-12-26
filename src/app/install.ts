import { useSyncExternalStore } from 'react';

interface InstallPromptEvent extends Event {
  prompt(): Promise<unknown>;
}

let offer: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const setOffer = (event: InstallPromptEvent | null) => {
  offer = event;
  for (const listener of listeners) listener();
};

// The browser can fire this before React starts, so listen as soon as the script loads.
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  setOffer(event as InstallPromptEvent);
});
window.addEventListener('appinstalled', () => setOffer(null));

export function useInstallOffer(): (() => void) | null {
  const current = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => offer,
  );
  return current
    ? () => {
        void current.prompt();
        setOffer(null);
      }
    : null;
}

export const isInstalled = () =>
  matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
