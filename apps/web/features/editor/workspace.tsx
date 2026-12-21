'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ChangeEvent, type FormEvent } from 'react';
import { ArrowUpRight, Circle, Cloud, CloudOff, Diamond, Download, Eraser, Grid2X2, Hand, HelpCircle, History,
  ImagePlus, LayoutTemplate, LockKeyhole, Maximize, Menu, Minus, MousePointer2, Pencil, Plus, Redo2, Share2, Square,
  StickyNote, Type, Undo2, Upload, Wifi, WifiOff } from 'lucide-react';
import { Button, Input } from '@aryno/ui';
import { copyElements, insert, LOCAL, newElement, patch, remove, templateElements } from '@aryno/collaboration';
import type { BoardElement, BoardIdentity, ElementPatch, PublicUser, Role, Tool } from '@aryno/types';
import { idSchema, importedBoard, MAX_IMAGE } from '@aryno/validation';
import { Avatar } from '@/components/avatar';
import { Brand } from '@/components/brand';
import { ThemeToggle } from '@/components/theme';
import { boardHref, fetchBoard, json, request, RequestError } from '@/lib/api';
import { accountId, cachedBoards, documentKey, forgetBoard, rememberBoard, storeAccount } from '@/lib/offline';
import { useEditor } from '@/stores/editor';
import { useDarkTheme } from '@/hooks/use-theme';
import { logOut } from '@/features/account';
import { BoardProvider } from './provider';
import { bounds, contentBounds, fit, resolveArrow, screenToWorld, zoomAt } from './geometry';
import { Properties } from './properties';
import { ExportDialog, HelpDialog, HistoryDialog, ShareDialog, TemplatesDialog } from './dialogs';

const Canvas = dynamic(() => import('./canvas'), { ssr: false, loading: () => <div className="canvas-grid" /> });
const tools = [
  ['select', 'Selection', 'V', MousePointer2], ['hand', 'Hand', 'H', Hand],
  ['rectangle', 'Rectangle', 'R', Square], ['diamond', 'Diamond', 'D', Diamond],
  ['ellipse', 'Ellipse', 'O', Circle], ['circle', 'Circle', '', Circle],
  ['line', 'Line', 'L', Minus], ['arrow', 'Arrow', 'A', ArrowUpRight],
  ['freehand', 'Freehand', 'P', Pencil], ['text', 'Text', 'T', Type],
  ['sticky', 'Sticky note', '', StickyNote], ['image', 'Image', '', ImagePlus],
  ['eraser', 'Eraser', 'E', Eraser],
] as const;
type Panel = 'share' | 'help' | 'history' | 'templates' | 'export';
interface Loaded { board: BoardIdentity; user: PublicUser }

export function BoardRoute() {
  const [loaded, setLoaded] = useState<Loaded>();
  const [error, setError] = useState('');
  useEffect(() => {
    const id = new URLSearchParams(location.search).get('id');
    if (!id || !idSchema.safeParse(id).success) { setError('Choose a whiteboard from your dashboard.'); return; }
    const boardId = id;
    let mounted = true;
    async function load() {
      try {
        const user = await request<PublicUser>('/users/me');
        storeAccount(user.id);
        const board = await fetchBoard(boardId);
        const prior = cachedBoards(user.id).find((item) => item.id === boardId);
        if (board.role === 'VIEWER' && prior && prior.role !== 'VIEWER') {
          if (typeof indexedDB !== 'undefined') indexedDB.deleteDatabase(documentKey(user.id, boardId, prior.role));
        }
        rememberBoard(user.id, board);
        if (mounted) setLoaded({ board, user });
      } catch (err) {
        const uid = accountId();
        if (err instanceof RequestError && [401, 403, 404].includes(err.status)) {
          if (uid) forgetBoard(uid, boardId);
          if (err.status === 401) location.replace('/login?next=' + encodeURIComponent(boardHref(boardId)));
          else if (mounted) setError('This whiteboard is unavailable or your access has changed.');
          return;
        }
        const board = uid && cachedBoards(uid).find((item) => item.id === boardId);
        if (mounted && board && uid && !(err instanceof RequestError)) {
          setLoaded({ board, user: { id: uid, name: 'Offline account', image: null } });
        } else if (mounted) setError('Open this whiteboard online once to use it on this device.');
      }
    }
    void load();
    return () => { mounted = false; };
  }, []);
  if (error) return <main className="board-state"><Brand href="/dashboard" /><p role="alert">{error}</p>
    <Button asChild variant="outline"><Link href="/dashboard">Back to whiteboards</Link></Button></main>;
  if (!loaded) return <main className="board-state"><Brand href="/dashboard" /><p role="status">Opening whiteboard…</p></main>;
  return <Workspace initial={loaded} />;
}

function Workspace({ initial }: { initial: Loaded }) {
  const [board, setBoard] = useState(initial.board);
  const [provider, setProvider] = useState<BoardProvider>();
  const [lost, setLost] = useState(false);
  const updateBoard = useCallback((value: BoardIdentity) => {
    setBoard(value); rememberBoard(initial.user.id, value);
  }, [initial.user.id]);

  useEffect(() => {
    let alive = true;
    let current: BoardProvider;
    const reset = useEditor.getState().reset;
    reset();
    function start(role: Role) {
      current = new BoardProvider(initial.board.id, initial.user.id, role, (next) => {
        if (!alive || current !== instance) return;
        if (!next) {
          setLost(true);
          void current.destroy(true);
          return;
        }
        setBoard((previous) => {
          const modified = { ...previous, role: next };
          rememberBoard(initial.user.id, modified);
          return modified;
        });
        if ((next === 'VIEWER') !== (instance.getSnapshot().role === 'VIEWER')) {
          void instance.destroy(next === 'VIEWER').then(() => { if (alive && current === instance) start(next); });
        }
      });
      const instance = current;
      setProvider(instance);
      void instance.start();
    }
    start(initial.board.role);
    return () => { alive = false; void current.destroy(); };
  }, [initial]);
  if (lost) return <main className="board-state"><Brand href="/dashboard" /><p role="alert">Your access to this whiteboard has changed.</p>
    <Button asChild><Link href="/dashboard">Back to whiteboards</Link></Button></main>;
  if (!provider) return <main className="board-state"><p role="status">Opening whiteboard…</p></main>;
  return <Editor board={board} user={initial.user} provider={provider} changed={updateBoard} />;
}

function MiniMap({ elements, width, height }: { elements: BoardElement[]; width: number; height: number }) {
  const { camera, setCamera } = useEditor();
  const map = new Map(elements.map((item) => [item.id, item]));
  const entries = elements.map((element) => resolveArrow(element, map));
  const box = contentBounds(entries);
  const ratio = Math.min(118 / Math.max(1, box.width), 65 / Math.max(1, box.height), 0.65);
  const offsetX = (144 - box.width * ratio) / 2;
  const offsetY = (83 - box.height * ratio) / 2;
  const view = screenToWorld({ x: 0, y: 0 }, camera);
  const recenter = (x: number, y: number) => setCamera({ ...camera,
    x: width / 2 - ((x - offsetX) / ratio + box.x) * camera.zoom,
    y: height / 2 - ((y - offsetY) / ratio + box.y) * camera.zoom,
  });
  if (!elements.length) return null;
  return <button className="minimap" title="Navigate board" aria-label="Minimap, click to center"
    onClick={(event) => {
      if (!event.detail) { setCamera(fit(elements, width, height)); return; }
      const rect = event.currentTarget.getBoundingClientRect();
      recenter(event.clientX - rect.left, event.clientY - rect.top);
    }}>
    <svg viewBox="0 0 144 83" aria-hidden="true">
      {entries.slice(0, 600).map((item) => {
        const rect = bounds(item);
        return <rect key={item.id} x={(rect.x - box.x) * ratio + offsetX} y={(rect.y - box.y) * ratio + offsetY}
          width={Math.max(1, rect.width * ratio)} height={Math.max(1, rect.height * ratio)}
          fill={item.fill === 'transparent' ? 'var(--thumbnail-stroke)' : item.fill} stroke="var(--thumbnail-stroke)" strokeWidth=".65" rx="1" />;
      })}
      <rect x={(view.x - box.x) * ratio + offsetX} y={(view.y - box.y) * ratio + offsetY} width={width / camera.zoom * ratio}
        height={height / camera.zoom * ratio} fill="var(--accent)" fillOpacity=".12" stroke="var(--accent)" strokeWidth="1" />
    </svg>
  </button>;
}

function Editor({ board, user, provider, changed }: { board: BoardIdentity; user: PublicUser; provider: BoardProvider; changed: (board: BoardIdentity) => void }) {
  const state = useSyncExternalStore(provider.subscribe, provider.getSnapshot, provider.getSnapshot);
  const { camera, setCamera, tool, setTool, snap, setSnap, selected, setSelected, stickyTool, toggleSticky } = useEditor();
  const dark = useDarkTheme();
  const canEdit = state.role !== 'VIEWER' && state.status !== 'loading' && state.status !== 'forbidden';
  const [name, setName] = useState(board.title);
  const [dimensions, setDimensions] = useState({ width: 1, height: 1 });
  const [editing, setEditing] = useState<string | null>(null);
  const [space, setSpace] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [notice, setNotice] = useState('');
  const [menu, setMenu] = useState(false);
  const [imageBusy, setImageBusy] = useState(false);
  const clipboard = useRef<BoardElement[]>([]);
  const frame = useRef<HTMLDivElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const importInput = useRef<HTMLInputElement>(null);
  const entries = state.elements;
  const chosen = entries.filter((item) => selected.includes(item.id));
  const movable = chosen.filter((item) => !item.locked);
  const selectedIds = movable.map((item) => item.id);
  const nextZ = (entries.at(-1)?.z ?? 0) + 1;
  const center = () => screenToWorld({ x: dimensions.width / 2, y: dimensions.height / 2 }, camera);
  const remotePresence = state.presence.filter((peer) => peer.user.id !== user.id);
  const visiblePresence = [...new Map(remotePresence.map((peer) => [peer.user.id, peer])).values()];

  useEffect(() => {
    if (!frame.current) return;
    const resize = new ResizeObserver(([entry]) => {
      setDimensions({ width: Math.max(1, Math.round(entry.contentRect.width)), height: Math.max(1, Math.round(entry.contentRect.height)) });
    });
    resize.observe(frame.current);
    return () => resize.disconnect();
  }, []);
  useEffect(() => {
    if (new URLSearchParams(location.search).get('share') === '1') setPanel('share');
  }, []);
  useEffect(() => { setName(board.title); }, [board.title]);

  const announce = (value: string) => setNotice(value);
  function transaction(action: () => void) {
    if (!canEdit) return;
    provider.undo.stopCapturing();
    provider.doc.transact(action, LOCAL);
    provider.undo.stopCapturing();
  }
  function add(values: BoardElement[]) {
    transaction(() => insert(provider.doc, values));
    setSelected(values.map((item) => item.id));
    setTool('select');
  }
  function duplicate(values: BoardElement[]) {
    if (canEdit && values.length) add(copyElements(values, 24, 24, nextZ));
  }
  function apply(values: ElementPatch) { transaction(() => patch(provider.doc, selectedIds, values)); }
  function copy() {
    if (!chosen.length) return;
    clipboard.current = chosen;
    void navigator.clipboard?.writeText(JSON.stringify({ format: 'arynodraw', version: 1, elements: chosen })).catch(() => undefined);
    announce('Selection copied.');
  }
  async function paste() {
    if (!canEdit) return;
    if (clipboard.current.length) { duplicate(clipboard.current); return; }
    try {
      const data = importedBoard.safeParse(JSON.parse(await navigator.clipboard.readText()));
      if (!data.success) throw new Error();
      duplicate(data.data.elements.filter((item) => item.type !== 'image'));
    } catch { announce('Copy whiteboard elements to paste them here.'); }
  }
  function arrange(action: string) {
    if (!canEdit) return;
    if (action === 'duplicate') { duplicate(chosen); return; }
    if (action === 'delete') { transaction(() => remove(provider.doc, selectedIds)); setSelected(chosen.filter((item) => item.locked).map((item) => item.id)); return; }
    if (action === 'lock') { transaction(() => patch(provider.doc, selected, { locked: !chosen.every((item) => item.locked) })); return; }
    if (action === 'group' || action === 'ungroup') { apply({ groupId: action === 'group' ? crypto.randomUUID() : null }); return; }
    if (action === 'front' || action === 'back') {
      const baseline = action === 'front' ? nextZ : (entries[0]?.z ?? 0) - movable.length;
      transaction(() => movable.forEach((item, i) => patch(provider.doc, [item.id], { z: baseline + i })));
      return;
    }
    if (movable.length < 2) return;
    const group = contentBounds(movable);
    transaction(() => {
      if (action === 'distributeX' || action === 'distributeY') {
        if (movable.length < 3) return;
        const axis = action === 'distributeX' ? 'x' : 'y';
        const size = axis === 'x' ? 'width' : 'height';
        const ordered = movable.map((item) => ({ item, box: bounds(item) })).sort((a, b) => a.box[axis] - b.box[axis]);
        const gap = (group[size] - ordered.reduce((sum, { box }) => sum + box[size], 0)) / (ordered.length - 1);
        let position = group[axis];
        for (const { item, box } of ordered) {
          patch(provider.doc, [item.id], { [axis]: item[axis] + position - box[axis] });
          position += box[size] + gap;
        }
      } else for (const item of movable) {
        const box = bounds(item);
        const positions: Record<string, ElementPatch> = {
          left: { x: item.x + group.x - box.x }, center: { x: item.x + group.x - box.x + (group.width - box.width) / 2 },
          right: { x: item.x + group.x - box.x + group.width - box.width },
          top: { y: item.y + group.y - box.y }, middle: { y: item.y + group.y - box.y + (group.height - box.height) / 2 },
          bottom: { y: item.y + group.y - box.y + group.height - box.height },
        };
        if (positions[action]) patch(provider.doc, [item.id], positions[action]);
      }
    });
  }

  function chooseTool(value: Tool) {
    if (!canEdit && !['select', 'hand'].includes(value)) return;
    if (value === 'image') { imageInput.current?.click(); return; }
    setTool(value);
    if (value !== 'select') { setSelected([]); setEditing(null); }
  }
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if ((event.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable="true"]') || panel) return;
      const command = event.metaKey || event.ctrlKey;
      const value = event.key.toLowerCase();
      if (command) {
        if (value === 'z' || value === 'y') {
          if (canEdit) { event.preventDefault(); event.shiftKey || value === 'y' ? provider.undo.redo() : provider.undo.undo(); }
        } else if (value === 'a') { event.preventDefault(); setSelected(entries.map((entry) => entry.id)); }
        else if (value === 'c') { event.preventDefault(); copy(); }
        else if (value === 'd' && canEdit) { event.preventDefault(); duplicate(chosen); }
        else if (value === 'v' && canEdit) { event.preventDefault(); void paste(); }
      } else if (value === ' ') { event.preventDefault(); setSpace(true); }
      else if (value === 'delete' || value === 'backspace') { event.preventDefault(); arrange('delete'); }
      else if (value === 'escape') { setSelected([]); setTool('select'); setEditing(null); setMenu(false); }
      else if (value === '?') { event.preventDefault(); setPanel('help'); }
      else {
        const match = tools.find(([, , shortcut]) => shortcut.toLowerCase() === value);
        if (match) chooseTool(match[0]);
      }
    }
    const release = (event: KeyboardEvent) => { if (event.key === ' ') setSpace(false); };
    const blur = () => setSpace(false);
    window.addEventListener('keydown', key); window.addEventListener('keyup', release); window.addEventListener('blur', blur);
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('keyup', release); window.removeEventListener('blur', blur); };
  });

  function changeZoom(amount?: number) {
    setCamera(zoomAt(camera, { x: dimensions.width / 2, y: dimensions.height / 2 }, amount === undefined ? 1 : camera.zoom * amount));
  }
  async function rename(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || trimmed === board.title) { setName(board.title); return; }
    try { changed(await request<BoardIdentity>(`/boards/${board.id}`, json('PATCH', { title: trimmed }))); }
    catch (error) { setName(board.title); announce(error instanceof Error ? error.message : 'Could not rename whiteboard.'); }
  }
  async function uploadImage(file: File) {
    if (file.size > MAX_IMAGE) throw new Error('Choose an image no larger than 5 MB.');
    const form = new FormData(); form.append('file', file);
    return request<{ id: string }>(`/boards/${board.id}/assets`, { method: 'POST', body: form });
  }
  async function image(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !canEdit) return;
    setImageBusy(true);
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 340 / Math.max(bitmap.width, bitmap.height));
      const size = { width: bitmap.width * scale, height: bitmap.height * scale };
      bitmap.close();
      const asset = await uploadImage(file);
      const origin = center();
      add([{ ...newElement('rectangle', { x: origin.x - size.width / 2, y: origin.y - size.height / 2 }, nextZ), ...size, type: 'image', assetId: asset.id }]);
    } catch (error) { announce(error instanceof Error ? error.message : 'Image could not be uploaded.'); }
    finally { setImageBusy(false); }
  }
  async function loadJSON(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !canEdit) return;
    try {
      if (file.size > 24 * 1024 * 1024) throw new Error('Choose a JSON file smaller than 24 MB.');
      const data = importedBoard.safeParse(JSON.parse(await file.text()));
      if (!data.success) throw new Error('Choose a valid ArynoDraw JSON export.');
      const { elements, assets = {} } = data.data;
      if (!elements.length) throw new Error('The file contains no elements.');
      if (new Set(elements.map((item) => item.id)).size !== elements.length) throw new Error('The file contains duplicate element IDs.');
      const imageIds = [...new Set(elements.flatMap((item) => item.type === 'image' ? [item.assetId] : []))];
      if (imageIds.some((id) => !assets[id])) throw new Error('The export is missing one or more images.');
      const replacements = new Map<string, string>();
      for (const id of imageIds) {
        const blob = await fetch(assets[id]).then((response) => response.blob());
        const uploaded = await uploadImage(new File([blob], blob.type === 'image/png' ? 'image.png' : 'image.jpg', { type: blob.type }));
        replacements.set(id, uploaded.id);
      }
      const point = center(), box = contentBounds(elements);
      const clones = copyElements(elements, point.x - box.x - box.width / 2, point.y - box.y - box.height / 2, nextZ);
      for (const item of clones) if (item.type === 'image') item.assetId = replacements.get(item.assetId)!;
      add(clones);
    } catch (error) { announce(error instanceof Error ? error.message : 'Import failed.'); }
  }
  const statusLabels = { loading: 'Loading', connecting: 'Connecting', offline: 'Offline changes', saving: 'Saving…',
    received: 'Received · saving…', saved: 'All changes saved', readonly: 'View only', failed: 'Save failed', forbidden: 'Access changed' };
  const close = () => setPanel(null);
  return <main className="editor" aria-label={`Whiteboard: ${board.title}`}>
    <div className="canvas-frame" ref={frame}>
      <Canvas boardId={board.id} provider={provider} elements={entries} presence={remotePresence}
        width={dimensions.width} height={dimensions.height} dark={dark} canEdit={canEdit} editing={editing} onEditText={setEditing} space={space} />
    </div>
    <header className="editor-header">
      <div className="editor-document">
        <Brand href="/dashboard" compact />
        <div className="editor-menu"><Button size="icon" variant="ghost" aria-label="Main menu" aria-expanded={menu} onClick={() => setMenu(!menu)}><Menu size={19} /></Button>
          {menu && <div className="menu-panel">
            <Link href="/dashboard">All whiteboards</Link>
            <button disabled={!canEdit} onClick={() => { setMenu(false); setPanel('templates'); }}><LayoutTemplate size={16} /> Insert template</button>
            <button disabled={!canEdit} onClick={() => { setMenu(false); importInput.current?.click(); }}><Upload size={16} /> Import JSON</button>
            <button onClick={() => { setMenu(false); setPanel('export'); }}><Download size={16} /> Export</button>
            <button onClick={() => { setMenu(false); setPanel('history'); }}><History size={16} /> Version history</button>
            <button onClick={() => setSnap(!snap)}><Grid2X2 size={16} /> {snap ? 'Disable snap to grid' : 'Enable snap to grid'}</button>
            <button onClick={() => { setMenu(false); setPanel('help'); }}><HelpCircle size={16} /> Keyboard shortcuts</button>
          </div>}
        </div>
        <div className="document-label">
          <form onSubmit={(event) => { void rename(event); }}>
            <Input aria-label="Whiteboard title" value={name} readOnly={!canEdit || !state.socketOpen} maxLength={120} onChange={(event) => setName(event.target.value)}
              onBlur={(event) => { if (event.currentTarget.value.trim() !== board.title) event.currentTarget.form?.requestSubmit(); }} />
          </form>
          <span className="save-status" role="status" data-status={state.status} data-testid="save-status">
            {state.socketOpen ? <Cloud size={12} /> : <CloudOff size={12} />} {statusLabels[state.status]}
          </span>
        </div>
      </div>
      <div className="editor-toolbar" aria-label="Drawing tools">{tools.map(([value, label, shortcut, Icon], index) =>
        <Button key={value} className={`${index === 2 || index === 9 ? 'tool-break' : ''} ${value === 'ellipse' ? 'ellipse-tool' : ''}`}
          size="icon" variant="ghost" title={shortcut ? `${label} (${shortcut})` : label} aria-label={label}
          aria-pressed={tool === value} disabled={(!canEdit && value !== 'select' && value !== 'hand') || (value === 'image' && imageBusy)}
          onClick={() => chooseTool(value)}><Icon size={17} strokeWidth={1.75} /></Button>)}
        <Button size="icon" variant="ghost" aria-pressed={stickyTool} aria-label="Keep drawing tool active" title="Keep drawing tool active" onClick={toggleSticky}><LockKeyhole size={15} /></Button>
      </div>
      <div className="editor-people">
        <div className="avatar-stack" aria-label={`${visiblePresence.length} other collaborators online`}>
          {visiblePresence.slice(0, 4).map((peer) => <Avatar key={peer.user.id} user={peer.user} color={peer.user.color} />)}
        </div>
        <Button size="sm" onClick={() => setPanel('share')}><Share2 size={15} /> Share</Button>
        <details className="profile-menu"><summary aria-label="Profile menu"><Avatar user={user} size={32} /></summary>
          <div className="menu-panel"><Link href="/settings">Account settings</Link><div><ThemeToggle /></div>
            <button onClick={() => void logOut().catch((error) => announce(error.message))}>Log out</button></div></details>
      </div>
    </header>
    <Properties items={chosen} apply={apply} action={arrange} canEdit={canEdit} />
    <div className="editor-bottom-left">
      <div className="board-control">
        <Button size="icon" variant="ghost" aria-label="Zoom out" title="Zoom out" onClick={() => changeZoom(1 / 1.18)}><Minus size={17} /></Button>
        <Button size="sm" variant="ghost" aria-label="Reset zoom" title="Reset zoom" onClick={() => changeZoom()}>{Math.round(camera.zoom * 100)}%</Button>
        <Button size="icon" variant="ghost" aria-label="Zoom in" title="Zoom in" onClick={() => changeZoom(1.18)}><Plus size={17} /></Button>
        <Button size="icon" variant="ghost" aria-label="Fit content" title="Fit content" onClick={() => setCamera(fit(entries, dimensions.width, dimensions.height))}><Maximize size={16} /></Button>
      </div>
      <div className="board-control">
        <Button size="icon" variant="ghost" disabled={!canEdit} aria-label="Undo" title="Undo" onClick={() => provider.undo.undo()}><Undo2 size={18} /></Button>
        <Button size="icon" variant="ghost" disabled={!canEdit} aria-label="Redo" title="Redo" onClick={() => provider.undo.redo()}><Redo2 size={18} /></Button>
      </div>
    </div>
    {entries.length === 0 && canEdit && <div className="board-empty"><span className="feature-icon"><Pencil size={22} /></span><h2>Start with a sketch</h2>
      <p>Pick a tool above or insert an editable template.</p><Button size="sm" variant="outline" onClick={() => setPanel('templates')}>Browse templates</Button></div>}
    {(notice || state.message) && <div className="editor-notice" role="status">{notice || state.message}
      {notice && <Button variant="ghost" size="sm" onClick={() => setNotice('')}>Dismiss</Button>}
      {state.status === 'failed' && <Button variant="ghost" size="sm" onClick={provider.retrySave}>Retry save</Button>}</div>}
    <div className="editor-bottom-right">
      <MiniMap elements={entries} width={dimensions.width} height={dimensions.height} />
      <div className="connection-controls"><span className="board-control connection" data-online={state.socketOpen}>
        {state.socketOpen ? <Wifi size={14} /> : <WifiOff size={14} />}{state.socketOpen ? 'Online' : state.status === 'offline' ? 'Offline' : 'Connecting'}</span>
        <Button size="icon" variant="outline" aria-label="Keyboard shortcuts" title="Keyboard shortcuts" onClick={() => setPanel('help')}><HelpCircle size={18} /></Button></div>
    </div>
    <input ref={imageInput} type="file" accept="image/png,image/jpeg" hidden onChange={(event) => void image(event)} />
    <input ref={importInput} type="file" accept="application/json,.json" hidden onChange={(event) => void loadJSON(event)} />
    {panel === 'share' && <ShareDialog board={board} close={close} changed={changed} />}
    {panel === 'history' && <HistoryDialog id={board.id} canEdit={canEdit && state.socketOpen} close={close} />}
    {panel === 'help' && <HelpDialog close={close} />}
    {panel === 'templates' && <TemplatesDialog close={close} choose={(id) => {
      const point = center();
      add(templateElements(id, point.x - 325, point.y - 60).map((item) => ({ ...item, z: item.z + nextZ })));
    }} />}
    {panel === 'export' && <ExportDialog board={board} elements={entries} selected={selected} close={close} />}
  </main>;
}
