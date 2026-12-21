'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Archive, ArrowDownUp, ArrowUpRight, Clock, Copy, Ellipsis, Folder, Grid2X2, LayoutTemplate, Link2, List, Pencil, Plus, Search, Settings, Star, Trash2, Users } from 'lucide-react';
import { Button, Input, Skeleton } from '@aryno/ui';
import { templateElements, templates } from '@aryno/collaboration';
import * as m from 'motion/react-m';
import type { BoardIdentity, PublicUser } from '@aryno/types';
import { Avatar } from '@/components/avatar';
import { Brand } from '@/components/brand';
import { Dialog } from '@/components/dialog';
import { ThemeToggle } from '@/components/theme';
import { api, boardHref, json, request, RequestError } from '@/lib/api';
import { accountId, cachedBoards, storeAccount } from '@/lib/offline';
import { logOut } from './account';

const sections = [
  { key: 'recent', label: 'Recent', icon: Clock }, { key: 'mine', label: 'My whiteboards', icon: Folder },
  { key: 'shared', label: 'Shared with me', icon: Users }, { key: 'starred', label: 'Starred', icon: Star },
  { key: 'templates', label: 'Templates', icon: LayoutTemplate }, { key: 'archive', label: 'Archive', icon: Archive },
  { key: 'trash', label: 'Trash', icon: Trash2 },
] as const;
type Scope = typeof sections[number]['key'];
function dateTime(value: string) { return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value)); }

export function Thumbnail({ preview }: { preview: BoardIdentity['preview'] }) {
  const useful = preview.filter((item) => item.width > 2 || item.height > 2);
  const minX = Math.min(...useful.map((item) => item.x));
  const minY = Math.min(...useful.map((item) => item.y));
  const width = Math.max(1, ...useful.map((item) => item.x + item.width - minX));
  const height = Math.max(1, ...useful.map((item) => item.y + item.height - minY));
  return <div className="thumbnail" aria-hidden="true">
    {useful.length ? <svg viewBox={`-15 -15 ${width + 30} ${height + 30}`}>
      {useful.map((item, i) => {
        const x = item.x - minX, y = item.y - minY;
        const attrs = { fill: item.fill === 'transparent' ? 'none' : item.fill, stroke: 'var(--thumbnail-stroke)', strokeWidth: 1.4, vectorEffect: 'non-scaling-stroke' };
        if (item.type === 'ellipse' || item.type === 'circle') return <ellipse key={i} cx={x + item.width / 2} cy={y + item.height / 2} rx={item.width / 2} ry={item.height / 2} {...attrs} />;
        if (item.type === 'line' || item.type === 'arrow') return <line key={i} x1={x} y1={y} x2={x + item.width} y2={y + item.height} {...attrs} />;
        return <rect key={i} x={x} y={y} width={item.width} height={item.height} rx={4} {...attrs} />;
      })}
    </svg> : <LayoutTemplate size={24} strokeWidth={1.3} />}
  </div>;
}

export function Dashboard() {
  const router = useRouter();
  const [scope, setScope] = useState<Scope>('recent');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('recent');
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [list, setList] = useState<BoardIdentity[]>([]);
  const [person, setPerson] = useState<PublicUser | null>(null);
  const [nextPage, setNextPage] = useState<number | null>(null);
  const [pending, setPending] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [offline, setOffline] = useState(false);
  const [dialog, setDialog] = useState<{ kind: 'new' | 'rename' | 'trash'; board?: BoardIdentity } | null>(null);
  const [title, setTitle] = useState('');
  const [menu, setMenu] = useState<string | null>(null);
  useEffect(() => {
    const fromUrl = new URLSearchParams(location.search).get('scope');
    const initial = sections.find((item) => item.key === fromUrl);
    if (initial) setScope(initial.key);
    if (localStorage.getItem('aryno:dashboardView') === 'list') setView('list');
    void request<PublicUser>('/users/me').then((profile) => {
      setPerson(profile); storeAccount(profile.id);
    }).catch((err) => { if (err instanceof RequestError && err.status === 401) router.replace('/login'); });
  }, [router]);

  const load = useCallback(async (page = 1, signal?: AbortSignal) => {
    if (scope === 'templates') { setPending(false); return; }
    setPending(true); setError('');
    try {
      const result = await request<{ items: BoardIdentity[]; nextPage: number | null }>(
        '/boards?' + new URLSearchParams({ scope, q: query, sort, page: String(page) }), { signal });
      if (signal?.aborted) return;
      setList((previous) => page === 1 ? result.items : [...previous, ...result.items]);
      setNextPage(result.nextPage);
      setOffline(false);
    } catch (err) {
      if (signal?.aborted) return;
      if (err instanceof RequestError && err.status === 401) { router.replace('/login'); return; }
      const id = accountId();
      if (id && !(err instanceof RequestError)) {
        setList(cachedBoards(id).filter((board) => board.title.toLowerCase().includes(query.toLowerCase()) &&
          (scope === 'recent' || (scope === 'mine' && board.role === 'OWNER') || (scope === 'shared' && board.role !== 'OWNER') ||
           (scope === 'starred' && board.starred))));
        setNextPage(null); setOffline(true);
      } else setError(err instanceof Error ? err.message : 'Could not load your whiteboards.');
    } finally { if (!signal?.aborted) setPending(false); }
  }, [query, router, scope, sort]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => void load(1, controller.signal), 140);
    const online = () => void load(1, controller.signal);
    window.addEventListener('online', online);
    return () => { clearTimeout(timer); controller.abort(); window.removeEventListener('online', online); };
  }, [load]);

  async function create(name: string, template?: string) {
    const { data, error } = await api().api.boards.post({ title: name.trim(), template });
    if (error || !data) throw new Error('Could not create this whiteboard.');
    router.push(boardHref(data.id));
  }
  async function run(action: () => Promise<unknown>, refresh = true) {
    setBusy(true); setError(''); setMenu(null);
    try { await action(); setDialog(null); if (refresh) await load(); }
    catch (err) { setError(err instanceof Error ? err.message : 'The action failed.'); }
    finally { setBusy(false); }
  }
  function open(next: typeof dialog) { setMenu(null); setTitle(next?.board?.title ?? 'Untitled whiteboard'); setDialog(next); }
  function selectSection(next: Scope) {
    setScope(next); setMenu(null); history.replaceState(null, '', next === 'recent' ? '/dashboard' : `/dashboard?scope=${next}`);
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (dialog?.kind === 'new') void run(() => create(title), false);
    if (dialog?.kind === 'rename') void run(() => request(`/boards/${dialog.board!.id}`, json('PATCH', { title })));
    if (dialog?.kind === 'trash') void run(() => request(`/boards/${dialog.board!.id}`, { method: 'DELETE' }));
  }
  const currentSection = sections.find((item) => item.key === scope)!;
  const visibleTemplates = useMemo(() => {
    if (scope !== 'templates') return [];
    const term = query.toLowerCase();
    return templates.filter((item) => item.name.toLowerCase().includes(term))
      .map((item) => ({ ...item, preview: templateElements(item.id) }));
  }, [query, scope]);
  const EmptyIcon = query ? Search : currentSection.icon;
  return <div className="dashboard">
    <aside className="dashboard-sidebar">
      <Brand href="/dashboard" />
      <nav aria-label="Whiteboard library">
        {sections.map(({ key, label, icon: Icon }) =>
          <button key={key} type="button" aria-current={scope === key ? 'page' : undefined} onClick={() => selectSection(key)}>
            <Icon size={17} /> {label}
          </button>)}
      </nav>
      <div className="sidebar-bottom"><Link href="/settings"><Settings size={17} /> Settings</Link><ThemeToggle /></div>
    </aside>
    <main className="library">
      <header className="library-header">
        <label className="search-field"><Search size={17} /><Input type="search" aria-label={scope === 'templates' ? 'Search templates' : 'Search whiteboards'}
          placeholder={scope === 'templates' ? 'Search templates…' : 'Search whiteboards…'} value={query}
          onChange={(event) => setQuery(event.target.value)} /></label>
        {person && <details className="profile-menu"><summary aria-label="Account menu"><Avatar user={person} size={33} /></summary>
          <div className="menu-panel"><Link href="/settings">Account settings</Link><button onClick={() => void run(logOut, false)}>Log out</button></div></details>}
      </header>
      <section className="library-main">
        <div className="library-intro">
          <div><h1>{currentSection.label}</h1>
            {scope === 'templates' && <p>Start from an editable diagram.</p>}
            {scope === 'trash' && <p>Restore whiteboards you’ve moved to trash.</p>}
          </div>
          {scope !== 'trash' && <Button disabled={offline || busy} onClick={() => open({ kind: 'new' })}><Plus size={17} /> New whiteboard</Button>}
        </div>
        {offline && <p className="notice">Offline. Showing whiteboards previously opened on this device.</p>}
        {error && <p className="error-message" role="alert">{error}</p>}
        {scope === 'templates' ? (visibleTemplates.length ? <div className="board-grid">{visibleTemplates.map((item) =>
          <button disabled={busy || offline} className="board-card template-card" key={item.id} onClick={() => void run(() => create(item.name, item.id), false)}>
            <Thumbnail preview={item.preview} />
            <span className="template-label"><strong>{item.name}</strong><ArrowUpRight size={15} /></span>
          </button>)}</div> : <div className="empty-state">
            <span className="feature-icon"><Search size={20} /></span><h2>No matching templates</h2>
            <Button variant="outline" onClick={() => setQuery('')}>Clear search</Button>
          </div>) : <>
          <div className="library-options">
            <label><ArrowDownUp size={15} /><select aria-label="Sort whiteboards" value={sort} onChange={(event) => setSort(event.target.value)}>
              <option value="recent">Last modified</option><option value="oldest">Oldest first</option><option value="title">Title</option>
            </select></label>
            <div className="segmented">
              {([['grid', Grid2X2], ['list', List]] as const).map(([value, Icon]) => <Button key={value} size="icon" variant="ghost" aria-label={`${value} view`}
                aria-pressed={view === value} onClick={() => { setView(value); localStorage.setItem('aryno:dashboardView', value); }}><Icon size={16} /></Button>)}
            </div>
          </div>
          {pending && !list.length ? <div className="board-grid" role="status" aria-label="Loading whiteboards">{[0, 1, 2].map((item) => (
            <div key={item} className="overflow-hidden rounded-xl bg-surface" aria-hidden>
              <Skeleton className="h-36 rounded-none" /><div className="space-y-2 p-4"><Skeleton className="h-4 w-1/2" /><Skeleton className="h-3 w-1/3" /></div>
            </div>
          ))}</div> :
            !list.length ? <div className="empty-state"><span className="feature-icon"><EmptyIcon size={21} /></span>
              <h2>{query ? 'No matching whiteboards' : 'No whiteboards here yet'}</h2>
              {query ? <Button variant="outline" onClick={() => setQuery('')}>Clear search</Button> : scope === 'recent' || scope === 'mine' ?
                <Button disabled={offline} onClick={() => open({ kind: 'new' })}>Create a whiteboard</Button> : null}</div> :
              <m.div initial={{ opacity: .8 }} animate={{ opacity: 1 }} transition={{ duration: .18 }}
                className={`board-grid ${view === 'list' ? 'list-view' : ''}`}>{list.map((item) => <article className="board-card" key={item.id}>
                {item.deletedAt ? <Thumbnail preview={item.preview} /> : <a className="board-preview-link" href={boardHref(item.id)} aria-label={`Open ${item.title}`}><Thumbnail preview={item.preview} /></a>}
                <div className="card-info">
                  <div className="card-title">{item.deletedAt ? <strong>{item.title}</strong> : <a href={boardHref(item.id)}>{item.title}</a>}
                    {item.starred && <Star className="starred" size={14} fill="currentColor" />}
                  </div>
                  <p>{item.owner.name} · {dateTime(item.updatedAt)}</p>
                  <div className="card-sharing"><span>{item.members.length || item.linkSharing ? <><Users size={13} /> Shared</> : 'Private'}</span>
                    <div className="avatar-stack">{item.members.slice(0, 4).map(({ user }) => <Avatar key={user.id} user={user} size={23} />)}</div>
                  </div>
                </div>
                {!offline && <div className="card-menu"><Button size="icon" variant="ghost" aria-label={`Actions for ${item.title}`}
                  aria-expanded={menu === item.id} onClick={() => setMenu((openId) => openId === item.id ? null : item.id)}><Ellipsis size={17} /></Button>
                  {menu === item.id && <div className="menu-panel">
                    {item.deletedAt ? <button onClick={() => void run(() => request(`/boards/${item.id}`, json('PATCH', { trashed: false })))}><Archive size={15} /> Restore</button> : <>
                      <button onClick={() => void run(() => request(`/boards/${item.id}/star`, json('POST', { starred: !item.starred })))}><Star size={15} /> {item.starred ? 'Unstar' : 'Star'}</button>
                      {item.role !== 'VIEWER' && <>
                        <button onClick={() => open({ kind: 'rename', board: item })}><Pencil size={15} /> Rename</button>
                        <button onClick={() => void run(() => request(`/boards/${item.id}/duplicate`, { method: 'POST' }))}><Copy size={15} /> Duplicate</button>
                      </>}
                      {item.role === 'OWNER' && <>
                        <Link href={`${boardHref(item.id)}&share=1`}><Link2 size={15} /> Share</Link>
                        <button onClick={() => void run(() => request(`/boards/${item.id}`, json('PATCH', { archived: !item.archivedAt })))}><Archive size={15} /> {item.archivedAt ? 'Unarchive' : 'Archive'}</button>
                        <button className="danger-text" onClick={() => open({ kind: 'trash', board: item })}><Trash2 size={15} /> Move to trash</button>
                      </>}
                    </>}
                  </div>}
                </div>}
              </article>)}</m.div>}
          {nextPage && <Button className="load-more" variant="outline" disabled={pending} onClick={() => void load(nextPage)}>Load more</Button>}
        </>}
      </section>
    </main>
    {dialog && <Dialog title={dialog.kind === 'new' ? 'New whiteboard' : dialog.kind === 'rename' ? 'Rename whiteboard' : 'Move to trash'} close={() => setDialog(null)}>
      <form className="stack" onSubmit={submit}>
        {dialog.kind === 'trash' ? <p>Move “{dialog.board?.title}” to trash? Shared access will be paused until it’s restored.</p>
          : <label>Whiteboard title<Input required maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} /></label>}
        {error && <p role="alert" className="error-message">{error}</p>}
        <Button disabled={busy || !title.trim()} variant={dialog.kind === 'trash' ? 'danger' : 'default'}>
          {dialog.kind === 'new' ? 'Create whiteboard' : dialog.kind === 'rename' ? 'Save name' : 'Move to trash'}</Button>
      </form>
    </Dialog>}
  </div>;
}
