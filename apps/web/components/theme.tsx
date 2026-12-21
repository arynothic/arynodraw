'use client';

import { useDarkTheme } from '@/hooks/use-theme';
import { Moon, Sun } from 'lucide-react';
import { Button } from '@aryno/ui';

export function setTheme(theme: string) {
  localStorage.setItem('aryno:theme', theme);
  document.documentElement.dataset.theme = theme === 'system'
    ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : theme;
  window.dispatchEvent(new Event('aryno:theme'));
}
export function ThemeToggle() {
  const dark = useDarkTheme();
  return <Button variant="ghost" size="icon" title={dark ? 'Light mode' : 'Dark mode'}
    aria-label={dark ? 'Light mode' : 'Dark mode'} onClick={() => setTheme(dark ? 'light' : 'dark')}>
    {dark ? <Sun size={17} /> : <Moon size={17} />}
  </Button>;
}
