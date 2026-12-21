import type { Metadata } from 'next';
import { Bootstrap } from '@/components/bootstrap';
import { MotionProvider } from '@/components/motion-provider';
import './globals.css';

export const metadata: Metadata = {
  title: 'ArynoDraw · A shared canvas for big ideas',
  description: 'Draw, map and think together on an infinite collaborative whiteboard.',
  icons: { icon: '/mark.svg' },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en" data-theme="dark" suppressHydrationWarning><body><Bootstrap /><MotionProvider>{children}</MotionProvider></body></html>;
}
