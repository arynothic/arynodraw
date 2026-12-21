'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Button, Input } from '@aryno/ui';
import { Brand } from '@/components/brand';
import { Avatar } from '@/components/avatar';
import { setTheme } from '@/components/theme';
import { authClient, json, request, RequestError } from '@/lib/api';
import { logOut } from './account';

export function Settings() {
  const [profile, setProfile] = useState({ name: '', email: '', image: '', theme: 'dark', snap: false });
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    void request<{ name: string; email: string; image: string | null; preferences: { theme: string; snap: boolean } | null }>('/users/me')
      .then((value) => { setProfile({ name: value.name, email: value.email, image: value.image ?? '',
        theme: value.preferences?.theme ?? localStorage.getItem('aryno:theme') ?? 'dark', snap: value.preferences?.snap ?? false }); setLoaded(true); })
      .catch((err) => { if (err instanceof RequestError && err.status === 401) location.replace('/login'); else setError('Settings could not be loaded.'); });
  }, []);
  async function save(event: FormEvent) {
    event.preventDefault(); setMessage(''); setError('');
    try {
      const { name, image, theme, snap } = profile;
      await request('/users/me', json('PATCH', { name, image: image || null, theme, snap }));
      setTheme(theme); localStorage.setItem('aryno:snap', String(snap)); setMessage('Settings saved.');
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save settings.'); }
  }
  return <main className="account-page"><div className="account-nav"><Brand href="/dashboard" /><Link href="/dashboard"><ArrowLeft size={15} /> Whiteboards</Link></div>
    <section className="account-card settings-card"><h1>Account settings</h1>
      <Avatar user={{ name: profile.name, image: profile.image }} size={48} />
      <form className="stack" onSubmit={save}>
        <label>Name<Input required value={profile.name} onChange={(event) => setProfile({ ...profile, name: event.target.value })} aria-label="Profile name" /></label>
        <label>Email<Input disabled value={profile.email} type="email" /></label>
        <label>Profile picture URL<Input type="url" placeholder="https://…" value={profile.image}
          onChange={(event) => setProfile({ ...profile, image: event.target.value })} /></label>
        <label>Appearance<select value={profile.theme} onChange={(event) => setProfile({ ...profile, theme: event.target.value })}>
          <option value="light">Light</option><option value="dark">Dark</option><option value="system">System</option>
        </select></label>
        <label className="check-label"><input type="checkbox" checked={profile.snap} onChange={(event) => setProfile({ ...profile, snap: event.target.checked })} /> Snap new drawings to grid</label>
        {message && <p className="notice" role="status">{message}</p>}{error && <p role="alert" className="error-message">{error}</p>}
        <Button disabled={!loaded}>Save settings</Button>
      </form>
      <div className="settings-actions">
        <Button variant="outline" disabled={!loaded} onClick={async () => {
          try {
            const result = await authClient.requestPasswordReset({ email: profile.email, redirectTo: new URL('/reset', location.origin).href });
            if (result.error) throw new Error(result.error.message);
            setMessage('Check your email for a password reset link.');
          } catch (err) { setError(err instanceof Error ? err.message : 'Could not request a reset.'); }
        }}>Reset password</Button>
        <Button variant="ghost" onClick={() => void logOut().catch((err) => setError(err.message))}>Log out</Button>
      </div>
    </section></main>;
}
