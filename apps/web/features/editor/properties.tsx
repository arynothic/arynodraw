'use client';

import { AlignCenter, AlignEndHorizontal, AlignStartHorizontal, BringToFront, Copy, Group, Lock, SendToBack, Trash2, Ungroup, Unlock } from 'lucide-react';
import { Button } from '@aryno/ui';
import type { BoardElement, ElementPatch } from '@aryno/types';

const strokes = ['#232631', '#7355d9', '#d85163', '#118475', '#d27b31', '#3176ba'];
const fills = ['transparent', '#eae5ff', '#fbe2e8', '#def4ec', '#fff1b8', '#dceeff'];

export function Properties({ items, apply, action, canEdit }: { items: BoardElement[];
  apply: (patch: ElementPatch) => void; action: (name: string) => void; canEdit: boolean }) {
  const first = items[0];
  if (!first) return null;
  const text = first.type === 'text' || first.type === 'sticky' ? first : null;
  const locked = items.every((item) => item.locked);
  const controls = [
    { name: 'duplicate', label: 'Duplicate', icon: Copy }, { name: 'front', label: 'Bring to front', icon: BringToFront },
    { name: 'back', label: 'Send to back', icon: SendToBack }, { name: 'lock', label: locked ? 'Unlock' : 'Lock', icon: locked ? Unlock : Lock },
    { name: 'delete', label: 'Delete', icon: Trash2 },
  ];
  return <aside className="properties-panel" aria-label="Element properties">
    <div className="properties-heading">{items.length > 1 ? `${items.length} selected` : first.type}</div>
    <fieldset disabled={!canEdit || locked}>
      <div className="property"><label>Stroke</label><div className="swatches">{strokes.map((stroke) =>
        <button key={stroke} type="button" className="swatch" aria-label={`Stroke ${stroke}`} aria-pressed={first.stroke === stroke}
          style={{ backgroundColor: stroke }} onClick={() => apply({ stroke })} />)}
        <input type="color" aria-label="Custom stroke color" value={first.stroke === 'transparent' ? '#232631' : first.stroke} onChange={(event) => apply({ stroke: event.target.value })} /></div></div>
      <div className="property"><label>Fill</label><div className="swatches">{fills.map((fill) =>
        <button key={fill} type="button" className="swatch" aria-label={`Fill ${fill}`} aria-pressed={first.fill === fill}
          data-transparent={fill === 'transparent'} style={{ backgroundColor: fill }} onClick={() => apply({ fill })} />)}
        <input type="color" aria-label="Custom fill color" value={first.fill === 'transparent' ? '#ffffff' : first.fill} onChange={(event) => apply({ fill: event.target.value })} /></div></div>
      <div className="property two-columns"><label>Stroke width<input type="number" min="0" max="40" value={first.strokeWidth}
        onChange={(event) => apply({ strokeWidth: Math.min(40, Math.max(0, Number(event.target.value))) })} /></label>
        <label>Stroke style<select value={first.strokeStyle} onChange={(event) => apply({ strokeStyle: event.target.value as BoardElement['strokeStyle'] })}>
          <option value="solid">Solid</option><option value="dashed">Dashed</option><option value="dotted">Dotted</option>
        </select></label></div>
      <div className="property two-columns"><label>Fill style<select value={first.fillStyle}
        onChange={(event) => apply({ fillStyle: event.target.value as BoardElement['fillStyle'], roughness: event.target.value === 'solid' ? first.roughness : Math.max(0.1, first.roughness) })}>
        <option value="solid">Solid</option><option value="hachure">Hachure</option><option value="cross-hatch">Cross-hatch</option>
      </select></label><label>Radius<input type="number" min="0" max="500" value={first.cornerRadius}
        onChange={(event) => apply({ cornerRadius: Math.min(500, Math.max(0, Number(event.target.value))) })} /></label></div>
      <div className="property"><label>Opacity <span>{Math.round(first.opacity * 100)}%</span>
        <input type="range" aria-label="Opacity" min="0" max="1" step=".05" value={first.opacity} onChange={(event) => apply({ opacity: Number(event.target.value) })} /></label></div>
      <div className="property"><label>Roughness <span>{first.roughness}</span>
        <input type="range" aria-label="Roughness" min="0" max="4" step=".1" value={first.roughness} onChange={(event) => apply({ roughness: Number(event.target.value) })} /></label></div>
      {text && <div className="property">
        <div className="two-columns"><label>Font<select value={text.fontFamily} onChange={(event) => apply({ fontFamily: event.target.value as typeof text.fontFamily })}>
          <option value="sans-serif">Sans serif</option><option value="serif">Serif</option><option value="monospace">Monospace</option>
        </select></label><label>Size<input type="number" min="8" max="200" value={text.fontSize}
          onChange={(event) => apply({ fontSize: Math.min(200, Math.max(8, Number(event.target.value))) })} /></label></div>
        <div className="property-actions">{(['left', 'center', 'right'] as const).map((align, index) => {
          const Icon = [AlignStartHorizontal, AlignCenter, AlignEndHorizontal][index];
          return <Button key={align} size="icon" variant="ghost" aria-label={`Align text ${align}`} aria-pressed={text.align === align} onClick={() => apply({ align })}><Icon size={15} /></Button>;
        })}</div>
      </div>}
      {first.type === 'arrow' && <div className="property"><label>Arrowheads<select value={first.arrowhead} onChange={(event) => apply({ arrowhead: event.target.value as typeof first.arrowhead })}>
        <option value="end">End</option><option value="both">Both ends</option><option value="none">None</option>
      </select></label></div>}
    </fieldset>
    <div className="property-actions">{controls.map(({ name, label, icon: Icon }) =>
      <Button key={name} size="icon" variant="ghost" aria-label={label} title={label} disabled={!canEdit || (locked && name !== 'lock' && name !== 'duplicate')}
        onClick={() => action(name)}><Icon size={15} /></Button>)}</div>
    {items.length > 1 && <div className="property-actions">
      <Button size="icon" variant="ghost" aria-label="Group" title="Group" disabled={!canEdit || locked} onClick={() => action('group')}><Group size={15} /></Button>
      <Button size="icon" variant="ghost" aria-label="Ungroup" title="Ungroup" disabled={!canEdit || locked} onClick={() => action('ungroup')}><Ungroup size={15} /></Button>
      <select aria-label="Align or distribute" value="" disabled={!canEdit || locked} onChange={(event) => action(event.target.value)}>
        <option value="">Arrange…</option><option value="left">Align left</option><option value="center">Align centers</option>
        <option value="right">Align right</option><option value="top">Align tops</option><option value="middle">Align middles</option>
        <option value="bottom">Align bottoms</option><option value="distributeX">Distribute horizontally</option><option value="distributeY">Distribute vertically</option>
      </select>
    </div>}
  </aside>;
}
