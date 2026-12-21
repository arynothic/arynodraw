'use client';

import { useId, useRef, useState, type PointerEvent } from 'react';
import { ArrowUpRight, Circle, Database, Globe, Hand, Minus, MousePointer2, Pencil, Plus, RotateCcw, Square, Workflow } from 'lucide-react';
import { Button } from '@aryno/ui';
import Link from 'next/link';
import { useInView, useReducedMotion } from 'motion/react';
import * as m from 'motion/react-m';

const original = [
  { id: 1, x: 6, y: 42, label: 'Web app', detail: 'Browser', Icon: Globe },
  { id: 2, x: 38, y: 30, label: 'API', detail: 'Requests & sessions', Icon: Workflow },
  { id: 3, x: 70, y: 42, label: 'Database', detail: 'Saved boards', Icon: Database },
];
const cardWidth = 24;
const cardHeight = 29;
const tools = [['select', MousePointer2], ['hand', Hand], ['rectangle', Square], ['ellipse', Circle], ['pen', Pencil]] as const;
type PreviewTool = typeof tools[number][0];
type Motion = { id: number; x: number; y: number; startX: number; startY: number };

export function LandingPreview() {
  const [items, setItems] = useState(original);
  const [tool, setTool] = useState<PreviewTool>('select');
  const [zoom, setZoom] = useState(100);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [paths, setPaths] = useState<string[]>([]);
  const [shapes, setShapes] = useState<{ x: number; y: number; type: string }[]>([]);
  const [dragging, setDragging] = useState(false);
  const motion = useRef<Motion | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const ink = useRef(false);
  const arrowId = useId();
  const inView = useInView(ref, { once: true, amount: .35 });
  const reduceMotion = useReducedMotion();

  function point(event: PointerEvent) {
    const box = ref.current!.getBoundingClientRect();
    return { x: ((event.clientX - box.left - offset.x) / (zoom / 100)) / box.width * 100,
      y: ((event.clientY - box.top - offset.y) / (zoom / 100)) / box.height * 100 };
  }
  function down(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || (event.target as HTMLElement).closest('button, a')) return;
    const p = point(event);
    const item = (event.target as HTMLElement).closest<HTMLElement>('[data-note]');
    if (tool === 'pen') { ink.current = true; setPaths((values) => [...values, `M${p.x} ${p.y}`]); }
    else if (tool === 'ellipse' || tool === 'rectangle') {
      setShapes((values) => [...values, { ...p, type: tool }]); return;
    } else if (tool === 'hand') motion.current = { id: 0, x: offset.x, y: offset.y, startX: event.clientX, startY: event.clientY };
    else if (item) {
      const source = items.find((note) => note.id === Number(item.dataset.note))!;
      motion.current = { id: source.id, x: source.x, y: source.y, startX: p.x, startY: p.y };
    } else return;
    setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const p = point(event);
    if (ink.current) setPaths((values) => [...values.slice(0, -1), `${values[values.length - 1]} L${p.x} ${p.y}`]);
    const current = motion.current;
    if (!current) return;
    if (!current.id) setOffset({ x: current.x + event.clientX - current.startX, y: current.y + event.clientY - current.startY });
    else setItems((values) => values.map((item) => item.id === current.id ? {
      ...item, x: current.x + p.x - current.startX, y: current.y + p.y - current.startY,
    } : item));
  }
  function reset() { setItems(original); setPaths([]); setShapes([]); setZoom(100); setOffset({ x: 0, y: 0 }); }
  const stop = () => { ink.current = false; motion.current = null; setDragging(false); };
  return <div className="preview-frame">
    <div className="preview-top"><div className="preview-title"><span className="preview-icon"><Workflow size={14} /></span> System map</div>
      <div className="preview-tools" role="group" aria-label="Preview drawing tools">{tools.map(([value, Icon]) =>
        <Button key={value} size="icon" variant="ghost" aria-pressed={tool === value} onClick={() => setTool(value)}
          title={value} aria-label={value}><Icon size={16} /></Button>)}</div>
      <Button asChild size="sm" variant="ghost"><Link href="/register" aria-label="Open a board">Open a board <ArrowUpRight size={14} /></Link></Button>
    </div>
    <div className="preview-canvas" ref={ref} data-tool={tool} data-dragging={dragging} onPointerDown={down} onPointerMove={move} onPointerUp={stop} onPointerCancel={stop}>
      <div className="preview-world" style={{ transform: `translate(${offset.x}px,${offset.y}px) scale(${zoom / 100})` }}>
        <svg className="preview-lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <defs><marker id={arrowId} markerUnits="userSpaceOnUse" markerWidth="2" markerHeight="3" refX="1.75" refY="1.5" orient="auto"><path d="M.35 .45L1.65 1.5 .35 2.55" fill="none" stroke="currentColor" strokeWidth=".35" /></marker></defs>
          {items.slice(1).map((note, i) => {
            const previous = items[i];
            const startX = previous.x + cardWidth;
            const startY = previous.y + cardHeight / 2;
            const endX = note.x - .5;
            const endY = note.y + cardHeight / 2;
            const midX = (startX + endX) / 2;
            const path = `M${startX} ${startY} C${midX} ${startY} ${midX} ${endY} ${endX} ${endY}`;
            return <g key={note.id}>
              <path d={path} markerEnd={`url(#${arrowId})`} fill="none" stroke="currentColor" strokeWidth=".38" />
              {inView && !reduceMotion && <m.path d={path} fill="none" stroke="var(--accent)" strokeWidth=".40" strokeLinecap="round"
                initial={{ pathLength: 0, opacity: 0 }} animate={{ pathLength: 1, opacity: [0, .65, 0] }}
                transition={{ duration: .85, delay: i * .12, ease: 'easeInOut' }} />}
            </g>;
          })}
          {paths.map((path, index) => <path key={index} d={path} stroke="var(--accent)" fill="none" strokeWidth=".4" strokeLinejoin="round" />)}
        </svg>
        {items.map(({ id, x, y, label, detail, Icon }) => <div key={id} data-note={id} className="preview-note" data-highlight={id === 2}
          style={{ left: `${x}%`, top: `${y}%`, width: `${cardWidth}%`, height: `${cardHeight}%` }}>
          <span className="preview-node-icon"><Icon size={15} /></span><strong>{label}</strong><small>{detail}</small>
        </div>)}
        {shapes.map((shape, index) => <div key={index} className={`preview-shape ${shape.type}`} style={{ left: `${shape.x}%`, top: `${shape.y}%` }} />)}
      </div>
      <div className="preview-zoom">
        <Button variant="ghost" size="icon" aria-label="Preview zoom out" onClick={() => setZoom((value) => Math.max(50, value - 10))}><Minus size={14} /></Button>
        <span>{zoom}%</span>
        <Button variant="ghost" size="icon" aria-label="Preview zoom in" onClick={() => setZoom((value) => Math.min(170, value + 10))}><Plus size={14} /></Button>
      </div>
      <Button size="icon" variant="outline" className="preview-reset" aria-label="Reset preview" title="Reset preview" onClick={reset}><RotateCcw size={15} /></Button>
    </div>
  </div>;
}
