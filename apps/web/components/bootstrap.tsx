'use client';

import { useEffect } from 'react';
import { setTheme } from './theme';

export function Bootstrap() {
  useEffect(() => {
    setTheme(localStorage.getItem('aryno:theme') ?? 'light');
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
    void navigator.serviceWorker.register('/sw.js').then(async () => {
      const { active } = await navigator.serviceWorker.ready;
      const staticAssets = new Set([
        ...Array.from(document.querySelectorAll<HTMLScriptElement>('script[src]'), (node) => node.src),
        ...performance.getEntriesByType('resource').map((item) => item.name),
      ]);
      active?.postMessage({ type: 'cache-static', urls: [...staticAssets].filter((url) => new URL(url).pathname.startsWith('/_next/static/')) });
    }).catch(() => undefined);
  }, []);
  return null;
}
