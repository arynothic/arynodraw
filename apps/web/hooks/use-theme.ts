'use client';

import { useSyncExternalStore } from 'react';

function subscribe(change: () => void) {
  window.addEventListener('aryno:theme', change);
  return () => window.removeEventListener('aryno:theme', change);
}

export function useDarkTheme() {
  return useSyncExternalStore(subscribe, () => document.documentElement.dataset.theme !== 'light', () => true);
}
