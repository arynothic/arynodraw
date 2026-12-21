'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Check, Clipboard, Link2, Trash2 } from 'lucide-react';
import { Button, Input } from '@aryno/ui';
import { templates } from '@aryno/collaboration';
import type { BoardElement, BoardIdentity, MemberRole, PublicUser } from '@aryno/types';
import { Dialog } from '@/components/dialog';
import { Avatar } from '@/components/avatar';
import { useDarkTheme } from '@/hooks/use-theme';
import { json, request } from '@/lib/api';
import { elementInk } from './appearance';
import { contentBounds, resolveArrow } from './geometry';
import { exportBoard, type ExportFormat } from './transfer';

export const shortcuts = [
  ['V', 'Selection'], ['H', 'Hand and pan'], ['R', 'Rectangle'], ['D', 'Diamond'], ['O', 'Ellipse'],
  ['A', 'Arrow'], ['L', 'Line'], ['P', 'Freehand'], ['T', 'Text'], ['E', 'Eraser'],
  ['Delete', 'Delete selection'], ['Ctrl / ⌘ + Z', 'Undo'], ['Ctrl / ⌘ + Shift + Z', 'Redo'],
  ['Ctrl / ⌘ + C', 'Copy'], ['Ctrl / ⌘ + V', 'Paste'], ['Ctrl / ⌘ + D', 'Duplicate'],
  ['Ctrl / ⌘ + A', 'Select all'], ['Space + drag', 'Pan canvas'],
];
export function HelpDialog({ close }: { close: () => void }) {
  return <Dialog title="Keyboard shortcuts" close={close}><div className="shortcut-list">
    {shortcuts.map(([key, label]) => <div key={key}><span>{label}</span><kbd>{key}</kbd></div>)}
  </div></Dialog>;
}

type Invitation = { id: string; email: string | null; role: MemberRole; revokedAt: string | null; expiresAt: string };
type Collaborator = { user: PublicUser; role: MemberRole };
export function ShareDialog({ board, close, changed }: { board: BoardIdentity; close: () => void; changed: (board: BoardIdentity) => void }) {
  const base = `/boards/${board.id}`;
  const owner = board.role === 'OWNER';
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<MemberRole>('VIEWER');
  const [link, setLink] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [people, setPeople] = useState<Collaborator[]>(board.members);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const refresh = useCallback(async () => {
    const result = await request<Collaborator[]>(base + '/members');
    setPeople(result);
    if (owner) setInvitations(await request<Invitation[]>(base + '/invitations'));
  }, [base, owner]);
  useEffect(() => { void refresh().catch((err) => setError(err.message)); }, [refresh]);
  async function perform(action: () => Promise<unknown>) {
    setBusy(true); setError(''); setNotice('');
    try { await action(); await refresh(); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not update sharing.'); }
    finally { setBusy(false); }
  }
  function invite(event: FormEvent) {
    event.preventDefault();
    void perform(async () => {
      const next = await request<{ url: string; delivered: boolean }>(base + '/invitations', json('POST', { email: email.trim() || undefined, role }));
      setLink(next.url); setCopied(false);
      setNotice(email ? (next.delivered ? 'Invitation sent.' : 'Copy the invitation link to send it.') : 'Link created.');
    });
  }
  return <Dialog title="Share whiteboard" close={close}>
    <div className="stack">
      <div className="share-person"><Avatar user={board.owner} /><span>{board.owner.name}</span><small>Owner</small></div>
      {people.map(({ user, role: current }) => <div className="share-person" key={user.id}>
        <Avatar user={user} /><span>{user.name}</span>
        {owner ? <><select aria-label={`Role for ${user.name}`} disabled={busy} value={current}
          onChange={(event) => void perform(() => request(base + '/members/' + user.id, json('PATCH', { role: event.target.value })))}>
          <option value="EDITOR">Editor</option><option value="VIEWER">Viewer</option></select>
          <Button size="icon" variant="ghost" aria-label={`Remove ${user.name}`} disabled={busy}
            onClick={() => void perform(() => request(base + '/members/' + user.id, { method: 'DELETE' }))}><Trash2 size={15} /></Button></>
          : <small>{current.toLowerCase()}</small>}
      </div>)}
      {owner && <>
        <label className="check-label share-link-toggle"><input type="checkbox" disabled={busy} checked={board.linkSharing} onChange={(event) => {
          const linkSharing = event.target.checked;
          void perform(async () => { changed(await request<BoardIdentity>(base, json('PATCH', { linkSharing }))); if (!linkSharing) setLink(''); });
        }} /><Link2 size={16} /> Allow invitation links</label>
        <form className="stack" onSubmit={invite}>
          <label>Invite by email<Input type="email" value={email} placeholder={board.linkSharing ? 'Optional for a shareable link' : 'name@example.com'}
            required={!board.linkSharing} onChange={(event) => setEmail(event.target.value)} /></label>
          <div className="share-controls"><select aria-label="Invitation role" value={role} onChange={(event) => setRole(event.target.value as MemberRole)}>
            <option value="VIEWER">Viewer</option><option value="EDITOR">Editor</option>
          </select><Button disabled={busy || (!board.linkSharing && !email.trim())}>{email ? 'Send invitation' : 'Create invite link'}</Button></div>
        </form>
        {link && <div className="share-controls"><Input readOnly value={link} aria-label="Invitation link" /><Button size="icon" variant="outline" aria-label="Copy invitation link"
          onClick={async () => { try { await navigator.clipboard.writeText(link); setCopied(true); } catch { setError('Select and copy the link.'); } }}>
          {copied ? <Check size={16} /> : <Clipboard size={16} />}</Button></div>}
        {invitations.filter((item) => !item.revokedAt && Date.parse(item.expiresAt) > Date.now()).map((item) =>
          <div className="share-person invitation" key={item.id}><Link2 size={15} /><span>{item.email ?? 'Shareable link'}</span><small>{item.role.toLowerCase()}</small>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void perform(async () => {
              await request(base + '/invitations/' + item.id, { method: 'DELETE' }); setLink('');
            })}>Revoke</Button></div>)}
      </>}
      {notice && <p className="notice" role="status">{notice}</p>}
      {error && <p className="error-message" role="alert">{error}</p>}
    </div>
  </Dialog>;
}

function VersionMiniature({ elements }: { elements: BoardElement[] }) {
  const dark = useDarkTheme();
  const map = new Map(elements.map((item) => [item.id, item]));
  const resolved = elements.map((item) => resolveArrow(item, map));
  const box = contentBounds(resolved);
  return <svg className="version-preview" viewBox={`${box.x - 20} ${box.y - 20} ${box.width + 40} ${box.height + 40}`} aria-label="Checkpoint preview">
    {resolved.map((element) => {
      const stroke = elementInk(element, dark);
      const shapeStyle = { fill: element.fill, stroke };
      return <g key={element.id} transform={`translate(${element.x} ${element.y}) rotate(${element.rotation})`} opacity={element.opacity}>
        {'points' in element ? <polyline points={element.points.join(' ')} stroke={stroke} strokeWidth={element.strokeWidth} fill="none" />
          : element.type === 'ellipse' || element.type === 'circle'
            ? <ellipse cx={element.width / 2} cy={element.height / 2} rx={element.width / 2} ry={element.height / 2} {...shapeStyle} />
            : element.type === 'diamond' ? <polygon points={`${element.width / 2},0 ${element.width},${element.height / 2} ${element.width / 2},${element.height} 0,${element.height / 2}`}
              {...shapeStyle} /> : <rect width={element.width} height={element.height} rx={element.cornerRadius} {...shapeStyle} />}
        {'text' in element && <text x="8" y={element.fontSize + 8} fontSize={element.fontSize} fontFamily={element.fontFamily} fill={stroke}>{element.text.slice(0, 70)}</text>}
      </g>;
    })}
  </svg>;
}

interface Version { id: string; name: string; createdAt: string; revision: number; restoredFromId: string | null; author: { name: string } | null }
export function HistoryDialog({ id, canEdit, close }: { id: string; canEdit: boolean; close: () => void }) {
  const base = `/boards/${id}/versions`;
  const [versions, setVersions] = useState<Version[]>([]);
  const [name, setName] = useState('');
  const [preview, setPreview] = useState<{ id: string; name: string; elements: BoardElement[]; revision: number }>();
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => setVersions(await request<Version[]>(base)), [base]);
  useEffect(() => { void refresh().catch((err) => setError(err.message)); }, [refresh]);
  async function action(operation: () => Promise<void>) {
    setBusy(true); setError(''); setMessage('');
    try { await operation(); }
    catch (err) { setError(err instanceof Error ? err.message : 'The version operation failed.'); }
    finally { setBusy(false); }
  }
  return <Dialog title="Version history" wide close={close}>
    {canEdit && <form className="share-controls" onSubmit={(event) => {
      event.preventDefault();
      void action(async () => { await request(base, json('POST', { name })); setName(''); await refresh(); setMessage('Checkpoint created.'); });
    }}><Input value={name} placeholder="Name this checkpoint" aria-label="Checkpoint name" required maxLength={120} onChange={(event) => setName(event.target.value)} />
      <Button disabled={busy || !name.trim()}>Create checkpoint</Button></form>}
    {versions.length === 0 && <p className="muted">No checkpoints yet.</p>}
    <div className="version-list">{versions.map((entry) => <button type="button" key={entry.id} onClick={() => void action(async () => {
      const value = await request<Omit<NonNullable<typeof preview>, 'id'>>(base + '/' + entry.id);
      setPreview({ ...value, id: entry.id });
    })} aria-pressed={entry.id === preview?.id}>
      <strong>{entry.name}</strong><small>{new Date(entry.createdAt).toLocaleString()} · {entry.author?.name ?? 'Former collaborator'}</small>
    </button>)}</div>
    {preview && <div className="stack"><h3>{preview.name}</h3><VersionMiniature elements={preview.elements} />
      {canEdit && <Button disabled={busy} onClick={() => void action(async () => {
        await request(base + '/' + preview.id + '/restore', json('POST', { revision: preview.revision }));
        setPreview(undefined); await refresh(); setMessage('Checkpoint restored as a new version.');
      })}>Restore as new version</Button>}
    </div>}
    {message && <p className="notice" role="status">{message}</p>}{error && <p className="error-message" role="alert">{error}</p>}
  </Dialog>;
}

export function TemplatesDialog({ choose, close }: { choose: (id: string) => void; close: () => void }) {
  return <Dialog title="Insert a template" close={close}><div className="template-list">
    {templates.map((entry) => <Button key={entry.id} variant="outline" onClick={() => { choose(entry.id); close(); }}>{entry.name}</Button>)}
  </div></Dialog>;
}

export function ExportDialog({ board, elements, selected, close }: { board: BoardIdentity; elements: BoardElement[]; selected: string[]; close: () => void }) {
  const [format, setFormat] = useState<ExportFormat>('png');
  const [scope, setScope] = useState('board');
  const [scale, setScale] = useState(1);
  const [transparent, setTransparent] = useState(false);
  const [dark, setDark] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <Dialog title="Export whiteboard" close={close}><form className="stack" onSubmit={(event) => {
    event.preventDefault(); setBusy(true); setError('');
    const source = scope === 'selection' ? elements.filter((item) => selected.includes(item.id)) : elements;
    void exportBoard(board.id, board.title, source, elements, { format, scale, transparent, dark })
      .then(close).catch((err) => setError(err.message)).finally(() => setBusy(false));
  }}>
    <label>Format<select value={format} onChange={(event) => setFormat(event.target.value as ExportFormat)}>
      <option value="png">PNG image</option><option value="svg">SVG vector</option><option value="pdf">PDF document</option><option value="json">Editable JSON</option>
    </select></label>
    <label>Export area<select value={scope} onChange={(event) => setScope(event.target.value)}>
      <option value="board">Entire board</option><option value="selection" disabled={!selected.length}>Selected elements</option>
    </select></label>
    {format !== 'json' && <>
      <label>Resolution scale<input type="number" min=".25" max="4" step=".25" value={scale} onChange={(event) => setScale(Number(event.target.value))} /></label>
      <label>Appearance<select value={dark ? 'dark' : 'light'} onChange={(event) => setDark(event.target.value === 'dark')}>
        <option value="light">Light</option><option value="dark">Dark</option>
      </select></label>
      <label className="check-label"><input type="checkbox" checked={transparent} onChange={(event) => setTransparent(event.target.checked)} /> Transparent background</label>
    </>}
    {error && <p className="error-message" role="alert">{error}</p>}
    <Button disabled={busy}>{busy ? 'Exporting…' : 'Download export'}</Button>
  </form></Dialog>;
}
