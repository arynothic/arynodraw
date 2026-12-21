import Link from 'next/link';
import { PencilRuler } from 'lucide-react';

export function Brand({ href = '/', compact = false }: { href?: string; compact?: boolean }) {
  return <Link href={href} className="brand" aria-label="ArynoDraw home">
    <span className="brand-mark"><PencilRuler size={18} strokeWidth={2.15} /></span>
    {!compact && <span>aryno<span className="brand-accent">draw</span><span className="brand-dot">.</span></span>}
  </Link>;
}
