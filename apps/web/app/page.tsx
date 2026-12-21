import Link from 'next/link';
import { ArrowDown, ArrowRight, Cloud, GitFork, Layers, MousePointer2, Shapes, Users } from 'lucide-react';
import { Button } from '@aryno/ui';
import { Brand } from '@/components/brand';
import { ThemeToggle } from '@/components/theme';
import { LandingPreview } from '@/features/landing-preview';

const features = [
  { icon: Users, title: 'Work together, live', copy: 'See edits, cursors, and selections as your team works across the same board.' },
  { icon: Shapes, title: 'Start with a sketch', copy: 'Draw freehand, connect shapes, or turn a note into a working diagram.' },
  { icon: Cloud, title: 'Keep going offline', copy: 'Edit a cached board when the connection drops. Changes merge when you reconnect.' },
];
const uses = [
  { icon: GitFork, title: 'System design', copy: 'Map services, dependencies, and data flows.' },
  { icon: Layers, title: 'Product planning', copy: 'Lay out journeys, priorities, and next steps.' },
  { icon: MousePointer2, title: 'Brainstorming', copy: 'Collect ideas and organize them together.' },
];

export default function Page() {
  return <div className="landing">
    <header className="landing-header"><div className="landing-nav">
      <Brand />
      <nav aria-label="Main navigation"><a href="#features">Features</a><a href="#use-cases">Use cases</a><a href="#try">Try the canvas</a></nav>
      <div className="nav-actions">
        <ThemeToggle />
        <Button asChild variant="ghost" size="sm"><Link href="/login">Log in</Link></Button>
        <Button asChild size="sm"><Link href="/register">Get started <ArrowRight size={14} /></Link></Button></div>
    </div></header>
    <main>
      <section className="hero">
        <div className="hero-copy">
          <p className="hero-kicker">The collaborative whiteboard</p>
          <h1>Give your ideas <span>room to grow.</span></h1>
          <p className="hero-description">Sketch ideas, plan projects, and map systems together on an infinite canvas.</p>
          <div className="hero-actions">
            <Button asChild><Link href="/register">Get started free <ArrowRight size={17} /></Link></Button>
            <Button asChild variant="outline"><a href="#try">Try the canvas <ArrowDown size={15} /></a></Button>
          </div>
        </div>
        <div id="try" className="preview-section" role="region" aria-label="Try the whiteboard">
          <LandingPreview />
          <p className="preview-caption">Drag a card or pick a drawing tool. Try it without signing in.</p>
        </div>
      </section>
      <section id="features" className="landing-section">
        <h2>A canvas for the way you work</h2>
        <div className="feature-grid">{features.map(({ icon: Icon, title, copy }) => <article key={title}><span className="feature-icon"><Icon size={22} /></span><h3>{title}</h3><p>{copy}</p></article>)}</div>
      </section>
      <section id="use-cases" className="landing-section uses">
        <div className="uses-header">
          <h2>Start with a template</h2>
          <Button asChild size="sm" variant="outline"><Link href="/dashboard?scope=templates">Browse templates <ArrowRight size={15} /></Link></Button>
        </div>
        <div className="use-grid">{uses.map(({ icon: Icon, title, copy }) => <article key={title}>
          <Icon size={19} className="text-accent-foreground" />
          <div><h3>{title}</h3><p>{copy}</p></div>
        </article>)}</div>
      </section>
    </main>
    <footer className="landing-footer"><Brand /><Link href="/login">Log in</Link></footer>
  </div>;
}
