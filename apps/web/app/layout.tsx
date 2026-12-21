import type { Metadata } from 'next';
import { Bootstrap } from '@/components/bootstrap';
import './globals.css';

export const metadata: Metadata = {
  title: 'ArynoDraw · A shared canvas for big ideas',
  description: 'Draw, map and think together on an infinite collaborative whiteboard.',
  icons: { icon: '/mark.svg' },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en" suppressHydrationWarning><body><Bootstrap />{children}</body></html>;
}
