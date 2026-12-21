'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Group, Layer, Line, Rect, Stage, Text, Transformer } from 'react-konva';
import type Konva from 'konva';
import { LOCAL, newElement, patch, insert, remove } from '@aryno/collaboration';
import type { BoardElement, ElementPatch, Point, Presence } from '@aryno/types';
import { useEditor } from '@/stores/editor';
import { elementInk } from './appearance';
import { boxBetween, bounds, overlaps, resolveArrow, screenToWorld, worldToScreen, shapeAt, snapPoint, zoomAt, type Camera } from './geometry';
import { RenderElement } from './render';
import type { BoardProvider } from './provider';

type Drag =
  | { kind: 'pan'; screen: Point; camera: Camera }
  | { kind: 'select'; start: Point; append: boolean }
  | { kind: 'draw'; start: Point; entry: BoardElement }
  | { kind: 'erase'; ids: Set<string> };
type KEvent = Konva.KonvaEventObject<MouseEvent | TouchEvent>;
type TextElement = BoardElement & { type: 'sticky' | 'text' };

interface Props {
  boardId: string;
  provider: BoardProvider;
  elements: BoardElement[];
  presence: Presence[];
  width: number;
  height: number;
  canEdit: boolean;
  dark: boolean;
  onEditText: (id: string | null) => void;
  editing: string | null;
  space: boolean;
}
const layerData = (camera: Camera) => ({ x: camera.x, y: camera.y, scaleX: camera.zoom, scaleY: camera.zoom });
const linked = (item: BoardElement) => item.type === 'arrow' && Boolean(item.startId || item.endId);
export default function Canvas({ boardId, provider, elements, presence, width, height, canEdit, dark, onEditText, editing, space }: Props) {
  const { camera, tool, selected, snap, stickyTool, setCamera, setSelected, setTool } = useEditor();
  const [draft, setDraft] = useState<BoardElement | null>(null);
  const [marquee, setMarquee] = useState<ReturnType<typeof boxBetween> | null>(null);
  const [moving, setMoving] = useState<{ ids: string[]; dx: number; dy: number } | null>(null);
  const [erased, setErased] = useState<Set<string>>(new Set());
  const stage = useRef<Konva.Stage>(null);
  const transformer = useRef<Konva.Transformer>(null);
  const nodes = useRef(new Map<string, Konva.Group>());
  const interaction = useRef<Drag | null>(null);
  const startPositions = useRef(new Map<string, Point>());
  const pinch = useRef<{ center: Point; distance: number; camera: Camera } | null>(null);
  const cursor = useRef<Point | null>(null);
  const remotePreview = useRef<Presence["preview"]>(undefined);
  const indexes = useMemo(() => new Map(elements.map((item) => [item.id, item])), [elements]);
  const shown = useMemo(() => {
    if (!moving) return indexes;
    const delta = new Map(indexes);
    for (const id of moving.ids) {
      const item = indexes.get(id);
      if (item) delta.set(id, { ...item, x: item.x + moving.dx, y: item.y + moving.dy });
    }
    return delta;
  }, [indexes, moving]);
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const visible = useMemo(() => {
    const viewport = { ...screenToWorld({ x: -100, y: -100 }, camera), width: (width + 200) / camera.zoom, height: (height + 200) / camera.zoom };
    return Array.from(shown.values()).map((item) => resolveArrow(item, shown))
      .filter((item) => (selectedSet.has(item.id) || overlaps(bounds(item), viewport)) && !erased.has(item.id));
  }, [shown, selectedSet, erased, camera, width, height]);

  useEffect(() => {
    const handles = selected.flatMap((id) => {
      const node = nodes.current.get(id), item = indexes.get(id);
      return node && item && !item.locked && !linked(item) ? [node] : [];
    });
    transformer.current?.nodes(canEdit && tool === 'select' && !editing ? handles : []);
    transformer.current?.getLayer()?.batchDraw();
  }, [selected, tool, editing, indexes, canEdit, camera.zoom]);

  useEffect(() => {
    provider.updatePresence({ cursor: cursor.current, selected, tool, preview: remotePreview.current }, true);
  }, [provider, selected, tool]);

  function finish(entry: BoardElement) {
    if (!canEdit) return;
    provider.undo.stopCapturing();
    insert(provider.doc, [entry]);
    provider.undo.stopCapturing();
    setSelected([entry.id]);
    if (!stickyTool || entry.type === 'text' || entry.type === 'sticky') setTool('select');
    if (entry.type === 'text' || entry.type === 'sticky') onEditText(entry.id);
  }

  function down(event: KEvent) {
    const touch = 'touches' in event.evt ? event.evt.touches : null;
    if (touch && touch.length > 1) { interaction.current = null; setDraft(null); setMarquee(null); return; }
    const point = stage.current?.getPointerPosition();
    if (!point || event.target.getParent()?.getClassName() === 'Transformer') return;
    const mouse = 'button' in event.evt ? event.evt : null;
    const isPan = space || tool === 'hand' || mouse?.button === 1;
    if (mouse && mouse.button !== 0 && !isPan) return;
    const start = snapPoint(screenToWorld(point, camera), snap);
    if (isPan) {
      interaction.current = { kind: 'pan', screen: point, camera };
      event.evt.preventDefault();
      return;
    }
    const hit = event.target.findAncestor('.board-element', true)?.id();
    if (tool === 'select') {
      if (hit) {
        const item = indexes.get(hit);
        const group = item?.groupId ? elements.filter((value) => value.groupId === item.groupId).map((value) => value.id) : [hit];
        if (mouse?.shiftKey) setSelected(selectedSet.has(hit) ? selected.filter((id) => !group.includes(id)) : [...new Set([...selected, ...group])]);
        else if (!selectedSet.has(hit)) setSelected(group);
      } else {
        if (!mouse?.shiftKey) setSelected([]);
        onEditText(null);
        interaction.current = { kind: 'select', start: screenToWorld(point, camera), append: Boolean(mouse?.shiftKey) };
      }
      return;
    }
    if (!canEdit || tool === 'image') return;
    if (tool === 'eraser') {
      const ids = new Set<string>();
      if (hit && !indexes.get(hit)?.locked) ids.add(hit);
      interaction.current = { kind: 'erase', ids };
      setErased(new Set(ids));
      return;
    }
    const entry = newElement(tool, start, (elements.at(-1)?.z ?? 0) + 1);
    if (entry.type === 'text' || entry.type === 'sticky') { finish(entry); return; }
    if (entry.type === 'arrow') entry.startId = shapeAt(elements, start);
    interaction.current = { kind: 'draw', start, entry };
    setDraft(entry);
  }

  function move(event: KEvent) {
    if ('touches' in event.evt && event.evt.touches.length >= 2) {
      event.evt.preventDefault();
      interaction.current = null;
      setDraft(null); setMarquee(null);
      const a = event.evt.touches[0], b = event.evt.touches[1];
      const rect = stage.current!.container().getBoundingClientRect();
      const center = { x: (a.clientX + b.clientX) / 2 - rect.left, y: (a.clientY + b.clientY) / 2 - rect.top };
      const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      const previous = pinch.current;
      if (previous && previous.distance > 0) {
        const next = zoomAt(previous.camera, previous.center, previous.camera.zoom * distance / previous.distance);
        setCamera({ ...next, x: next.x + center.x - previous.center.x, y: next.y + center.y - previous.center.y });
      } else pinch.current = { center, distance, camera };
      return;
    }
    const point = stage.current?.getPointerPosition();
    if (!point) return;
    const world = screenToWorld(point, camera);
    cursor.current = world;
    provider.updatePresence({ cursor: world, selected, tool, preview: remotePreview.current });
    const drag = interaction.current;
    if (!drag) return;
    if (drag.kind === 'pan') {
      setCamera({ ...drag.camera, x: drag.camera.x + point.x - drag.screen.x, y: drag.camera.y + point.y - drag.screen.y });
      return;
    }
    if (drag.kind === 'select') { setMarquee(boxBetween(drag.start, world)); return; }
    if (drag.kind === 'erase') {
      const shape = stage.current?.getIntersection(point);
      const id = shape?.findAncestor('.board-element', true)?.id();
      if (id && !indexes.get(id)?.locked && !drag.ids.has(id)) { drag.ids.add(id); setErased(new Set(drag.ids)); }
      return;
    }
    const end = snapPoint(world, snap && drag.entry.type !== 'freehand');
    const { start, entry } = drag;
    if ('points' in entry) {
      const x = end.x - start.x, y = end.y - start.y;
      if (entry.type === 'freehand') {
        const points = entry.points;
        if (points.length < 2998 && Math.hypot(x - points[points.length - 2], y - points[points.length - 1]) > 1.5 / camera.zoom) {
          entry.points = [...points, x, y];
          entry.width = Math.max(entry.width, Math.abs(x));
          entry.height = Math.max(entry.height, Math.abs(y));
        }
      } else {
        entry.points = [0, 0, x, y];
        entry.width = Math.abs(x); entry.height = Math.abs(y);
        if (entry.type === 'arrow') entry.endId = shapeAt(elements, end, entry.startId ?? undefined);
      }
    } else {
      const square = entry.type === 'circle' || ('shiftKey' in event.evt && event.evt.shiftKey);
      const length = Math.max(Math.abs(end.x - start.x), Math.abs(end.y - start.y));
      const target = square ? { x: start.x + Math.sign(end.x - start.x || 1) * length, y: start.y + Math.sign(end.y - start.y || 1) * length } : end;
      Object.assign(entry, boxBetween(start, target));
    }
    setDraft({ ...entry });
  }

  function up() {
    pinch.current = null;
    const drag = interaction.current;
    interaction.current = null;
    if (drag?.kind === 'select' && marquee && (marquee.width > 2 || marquee.height > 2)) {
      const matches = elements.filter((item) => overlaps(bounds(resolveArrow(item, indexes)), marquee));
      const groups = new Set(matches.flatMap((item) => item.groupId ? [item.groupId] : []));
      setSelected([...new Set([...(drag.append ? selected : []), ...matches.map((item) => item.id),
        ...elements.filter((item) => item.groupId && groups.has(item.groupId)).map((item) => item.id)])]);
    }
    if (drag?.kind === 'draw' && (drag.entry.width > 2 || drag.entry.height > 2)) finish(drag.entry);
    if (drag?.kind === 'erase' && canEdit && drag.ids.size) {
      provider.undo.stopCapturing(); remove(provider.doc, [...drag.ids]); provider.undo.stopCapturing();
      setSelected(selected.filter((id) => !drag.ids.has(id)));
    }
    setMarquee(null); setDraft(null); setErased(new Set());
  }

  function dragStart(event: KEvent, id: string) {
    event.cancelBubble = true;
    const ids = useEditor.getState().selected;
    const group = ids.includes(id) ? ids : [id];
    const origin = indexes.get(id);
    if (!origin) return;
    startPositions.current = new Map(group.flatMap((key) => {
      const item = indexes.get(key);
      return item && !item.locked && !linked(item) ? [[key, { x: item.x, y: item.y }] as const] : [];
    }));
    if (!ids.includes(id)) setSelected([id]);
  }

  function dragMove(event: KEvent, id: string) {
    event.cancelBubble = true;
    const origin = startPositions.current.get(id);
    if (!origin) return;
    const ids = [...startPositions.current.keys()];
    const position = snapPoint(event.target.position(), snap);
    event.target.position(position);
    const dx = position.x - origin.x, dy = position.y - origin.y;
    setMoving({ ids, dx, dy });
    remotePreview.current = ids.slice(0, 12).flatMap((key) => {
      const item = indexes.get(key);
      return item ? [{ id: key, x: item.x + dx, y: item.y + dy, width: item.width, height: item.height, rotation: item.rotation }] : [];
    });
    provider.updatePresence({ cursor: cursor.current, selected, tool, preview: remotePreview.current });
  }

  function dragEnd(event: KEvent, id: string) {
    event.cancelBubble = true;
    const origin = startPositions.current.get(id);
    if (origin && canEdit) {
      const next = snapPoint(event.target.position(), snap);
      provider.undo.stopCapturing();
      provider.doc.transact(() => {
        for (const [key, point] of startPositions.current) {
          patch(provider.doc, [key], { x: point.x + next.x - origin.x, y: point.y + next.y - origin.y });
        }
      }, LOCAL);
      provider.undo.stopCapturing();
    }
    setMoving(null);
    startPositions.current.clear();
    clearPreview();
  }

  function clearPreview() {
    remotePreview.current = undefined;
    provider.updatePresence({ cursor: cursor.current, selected, tool }, true);
  }

  function previewTransform() {
    if (!canEdit) return;
    remotePreview.current = (transformer.current?.nodes() ?? []).slice(0, 12).map((node) => ({
      id: node.id(), x: node.x(), y: node.y(), width: Math.max(0, node.width() * node.scaleX()),
      height: Math.max(0, node.height() * node.scaleY()), rotation: node.rotation(),
    }));
    provider.updatePresence({ cursor: cursor.current, selected, tool, preview: remotePreview.current });
  }

  function transform() {
    if (!canEdit) return;
    provider.undo.stopCapturing();
    provider.doc.transact(() => {
      for (const node of transformer.current?.nodes() ?? []) {
        const item = indexes.get(node.id());
        if (!item) continue;
        const sx = node.scaleX(), sy = node.scaleY();
        node.scaleX(1); node.scaleY(1);
        const size = { width: Math.max(1, item.width * sx), height: Math.max(1, item.height * sy) };
        if (item.type === 'circle') size.width = size.height = Math.max(size.width, size.height);
        const changes: ElementPatch = { x: node.x(), y: node.y(), rotation: node.rotation(), ...size };
        if ('points' in item) changes.points = item.points.map((value, index) => value * (index % 2 ? sy : sx));
        patch(provider.doc, [item.id], changes);
      }
    }, LOCAL);
    provider.undo.stopCapturing();
    clearPreview();
  }
  const activeText = editing ? indexes.get(editing) as TextElement | undefined : undefined;
  const textPosition = activeText ? worldToScreen(activeText, camera) : null;
  const unit = 20 * camera.zoom;
  const step = unit * Math.max(1, Math.ceil(8 / unit));
  const style = { backgroundSize: `${step}px ${step}px`, backgroundPosition: `${camera.x - step / 2}px ${camera.y - step / 2}px` };
  const activeDraft = draft ? resolveArrow(draft, shown) : null;
  const selectionStroke = dark ? '#75c2ff' : '#206bc1';
  return <div className="canvas-grid" style={style} data-tool={space ? 'hand' : tool} data-testid="canvas">
    <Stage ref={stage} width={width} height={height} onMouseDown={down} onMouseMove={move} onMouseUp={up}
      onTouchStart={down} onTouchMove={move} onTouchEnd={up} onTouchCancel={up}
      onMouseLeave={() => { cursor.current = null; provider.updatePresence({ cursor: null, selected, tool }, true); }}
      onWheel={(event) => {
        event.evt.preventDefault();
        const target = stage.current?.getPointerPosition();
        if (target) setCamera(zoomAt(camera, target, camera.zoom * Math.exp(-event.evt.deltaY * 0.002)));
      }}>
      <Layer {...layerData(camera)}>
        {visible.map((item) => <Group key={item.id} id={item.id} name="board-element" x={item.x} y={item.y} rotation={item.rotation}
          width={item.width} height={item.height} draggable={canEdit && tool === 'select' && !space && !item.locked && !linked(item)} opacity={item.opacity}
          ref={(node) => { if (node) nodes.current.set(item.id, node); else nodes.current.delete(item.id); }}
          onDragStart={(event) => dragStart(event, item.id)} onDragMove={(event) => dragMove(event, item.id)}
          onDragEnd={(event) => dragEnd(event, item.id)}
          onDblClick={() => { if (canEdit && !item.locked && (item.type === 'text' || item.type === 'sticky')) onEditText(item.id); }}
          onDblTap={() => { if (canEdit && !item.locked && (item.type === 'text' || item.type === 'sticky')) onEditText(item.id); }}>
          <RenderElement element={item} boardId={boardId} dark={dark} textEditing={editing === item.id} />
        </Group>)}
        {activeDraft && <Group x={activeDraft.x} y={activeDraft.y} listening={false}><RenderElement element={activeDraft} boardId={boardId} dark={dark} /></Group>}
        <Transformer ref={transformer} rotateEnabled flipEnabled={false} rotationSnaps={[0, 45, 90, 135, 180, 225, 270, 315]}
          anchorSize={8} anchorCornerRadius={2} anchorStroke={selectionStroke} borderStroke={selectionStroke} rotateAnchorOffset={22}
          ignoreStroke boundBoxFunc={(old, next) => next.width < 4 || next.height < 4 ? old : next} onTransform={previewTransform} onTransformEnd={transform} />
      </Layer>
      <Layer {...layerData(camera)} listening={false}>
        {visible.filter((item) => selectedSet.has(item.id) && (item.locked || linked(item) || !canEdit)).map((item) => {
          const box = bounds(item);
          return <Rect key={item.id} {...box} stroke={selectionStroke} strokeWidth={1.5 / camera.zoom} dash={[5 / camera.zoom, 3 / camera.zoom]} />;
        })}
        {marquee && <Rect {...marquee} fill={`${selectionStroke}22`} stroke={selectionStroke} strokeWidth={1 / camera.zoom} />}
        {presence.flatMap((peer, index) => peer.selected.flatMap((id) => {
          const item = shown.get(id);
          if (!item) return [];
          const preview = peer.preview?.find((pose) => pose.id === id);
          const outline = preview ? { x: preview.x, y: preview.y, width: preview.width, height: preview.height, rotation: preview.rotation }
            : bounds(resolveArrow(item, shown));
          return <Rect key={`${peer.user.id}-${index}-${id}`} {...outline} stroke={peer.user.color}
            strokeWidth={1.5 / camera.zoom} dash={[5 / camera.zoom, 3 / camera.zoom]} />;
        }))}
        {presence.filter((peer) => peer.cursor).map((peer, index) => <Group key={`${peer.user.id}-${index}`}
          x={peer.cursor!.x} y={peer.cursor!.y} scaleX={1 / camera.zoom} scaleY={1 / camera.zoom}>
          <Line points={[0, 0, 4, 17, 8, 11, 15, 10]} closed fill={peer.user.color} stroke="#ffffff" strokeWidth={1.2} />
          <Rect x={11} y={13} height={20} width={Math.min(148, peer.user.name.length * 7 + 14)} cornerRadius={4} fill={peer.user.color} />
          <Text x={17} y={17} text={peer.user.name.slice(0, 20)} fontSize={11} fill="#ffffff" />
        </Group>)}
      </Layer>
    </Stage>
    {activeText && textPosition && canEdit && <textarea aria-label="Element text" autoFocus value={activeText.text} maxLength={16000}
      className="canvas-text" style={{ left: textPosition.x, top: textPosition.y, width: Math.max(100, activeText.width * camera.zoom),
        height: Math.max(34, activeText.height * camera.zoom), color: elementInk(activeText, dark), fontFamily: activeText.fontFamily,
        fontSize: activeText.fontSize * camera.zoom, textAlign: activeText.align, padding: activeText.type === 'sticky' ? 12 * camera.zoom : 2,
        transform: `rotate(${activeText.rotation}deg)` }}
      onChange={(event) => patch(provider.doc, [activeText.id], { text: event.target.value })}
      onBlur={() => { provider.undo.stopCapturing(); onEditText(null); }}
      onKeyDown={(event) => { if (event.key === 'Escape' || (event.key === 'Enter' && (event.metaKey || event.ctrlKey))) event.currentTarget.blur(); }} />}
  </div>;
}
