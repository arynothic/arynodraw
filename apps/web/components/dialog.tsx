'use client';

import { useRef, type ReactNode } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { useReducedMotion } from 'motion/react';
import * as m from 'motion/react-m';
import { Button, cn } from '@aryno/ui';

export function Dialog({ title, close, children, wide = false }: { title: string; close: () => void; children: ReactNode; wide?: boolean }) {
  const returnFocus = useRef<HTMLElement | null>(null);
  const reduceMotion = useReducedMotion();

  return <DialogPrimitive.Root open onOpenChange={(open) => { if (!open) close(); }}>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-[#060b13]/60" asChild>
        <m.div initial={reduceMotion ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: .15 }} />
      </DialogPrimitive.Overlay>
      <DialogPrimitive.Content asChild aria-describedby={undefined}
        onOpenAutoFocus={() => {
          if (document.activeElement instanceof HTMLElement) returnFocus.current = document.activeElement;
        }}
        onCloseAutoFocus={(event) => {
          if (!returnFocus.current?.isConnected) return;
          event.preventDefault();
          returnFocus.current.focus();
        }}>
        <m.section className={cn('dialog fixed top-1/2 left-1/2 z-50 w-[calc(100%-2rem)] max-w-[470px] -translate-x-1/2 -translate-y-1/2', wide && 'max-w-[620px]')}
          initial={reduceMotion ? false : { opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }}
          transition={{ duration: .17, ease: 'easeOut' }}>
          <header><DialogPrimitive.Title>{title}</DialogPrimitive.Title></header>
          {children}
          <DialogPrimitive.Close asChild>
            <Button className="absolute top-3 right-3" size="icon" variant="ghost" aria-label="Close dialog"><X size={17} /></Button>
          </DialogPrimitive.Close>
        </m.section>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
