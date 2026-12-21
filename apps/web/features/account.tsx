'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { Button, Input } from '@aryno/ui';
import { Brand } from '@/components/brand';
import { authClient, request } from '@/lib/api';
import { setTheme } from '@/components/theme';
import { clearAccountCache } from '@/lib/offline';

type Mode = 'login' | 'register' | 'forgot' | 'reset';
const labels: Record<Mode, [string, string, string]> = {
  login: ['Welcome back', 'Sign in to open your whiteboards.', 'Sign in'],
  register: ['Create your account', 'Start a board and invite your team.', 'Create account'],
  forgot: ['Reset your password', 'We’ll send a reset link to your email.', 'Send reset link'],
  reset: ['Choose a new password', 'Use at least 10 characters.', 'Update password'],
};
function nextPage() {
  const path = new URLSearchParams(location.search).get('next');
  return path && path.startsWith('/') && !path.startsWith('//') && !path.includes('\\') ? path : '/dashboard';
}

export function Account({ mode }: { mode: Mode }) {
  const router = useRouter();
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [google, setGoogle] = useState(false);
  const [email, setEmail] = useState('');
  const [heading, description, action] = labels[mode];
  useEffect(() => { if (mode === 'login' || mode === 'register') {
    void request<{ google: boolean }>('/auth-options').then((data) => setGoogle(data.google)).catch(() => undefined);
  } }, [mode]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError(''); setMessage('');
    const data = new FormData(event.currentTarget);
    const password = String(data.get('password') ?? '');
    try {
      if (mode === 'login') {
        const result = await authClient.signIn.email({ email, password, callbackURL: new URL(nextPage(), location.origin).href });
        if (result.error) throw new Error(result.error.message);
        router.replace(nextPage());
      } else if (mode === 'register') {
        const result = await authClient.signUp.email({ name: String(data.get('name')), email, password,
          callbackURL: new URL(nextPage(), location.origin).href });
        if (result.error) throw new Error(result.error.message);
        if (result.data?.token) router.replace(nextPage());
        else setMessage('Check your email to verify your account.');
      } else if (mode === 'forgot') {
        const result = await authClient.requestPasswordReset({ email, redirectTo: new URL('/reset', location.origin).href });
        if (result.error) throw new Error(result.error.message);
        setMessage('If an account exists, a reset link is on its way.');
      } else {
        const token = new URLSearchParams(location.search).get('token');
        if (!token) throw new Error('Open the reset link from your email.');
        const result = await authClient.resetPassword({ token, newPassword: password });
        if (result.error) throw new Error(result.error.message);
        router.replace('/login');
      }
    } catch (err) { setError(err instanceof Error ? err.message : 'The request failed.'); }
    finally { setBusy(false); }
  }
  async function resend() {
    const result = await authClient.sendVerificationEmail({ email, callbackURL: new URL(nextPage(), location.origin).href });
    if (result.error) setError(result.error.message ?? 'Could not send the email.');
    else setMessage('Check your email for a new verification link.');
  }
  return <main className="account-page">
    <div className="account-nav"><Brand /><Link href="/"><ArrowLeft size={15} /> Back to home</Link></div>
    <section className="account-card"><h1>{heading}</h1><p>{description}</p>
      <form onSubmit={submit} className="stack">
        {mode === 'register' && <label>Name<Input name="name" autoComplete="name" required maxLength={120} /></label>}
        {mode !== 'reset' && <label>Email<Input name="email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>}
        {mode !== 'forgot' && <label>Password<Input name="password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          minLength={mode === 'login' ? 1 : 10} required maxLength={128} /></label>}
        {mode === 'login' && <Link className="account-forgot" href="/forgot">Forgot password?</Link>}
        {error && <p className="error-message" role="alert">{error}</p>}
        {message && <p className="notice" role="status">{message}</p>}
        <Button disabled={busy}>{busy ? 'Working…' : action}<ArrowRight size={16} /></Button>
      </form>
      {google && <Button variant="outline" className="full-width" onClick={async () => {
        try {
          const result = await authClient.signIn.social({ provider: 'google', callbackURL: new URL(nextPage(), location.origin).href });
          if (result.error) setError(result.error.message ?? 'Google sign-in failed.');
        } catch { setError('Google sign-in failed.'); }
      }}>Continue with Google</Button>}
      {(mode === 'login' || mode === 'register') && email && (error || message) &&
        <Button variant="ghost" size="sm" onClick={() => void resend().catch(() => setError('Could not send the email.'))}>Resend verification email</Button>}
      <div className="account-switch">{mode === 'login' ? <>New here? <Link href="/register">Create an account</Link></>
        : <Link href="/login">Back to sign in</Link>}</div>
    </section>
  </main>;
}

export async function logOut() {
  const result = await authClient.signOut();
  if (result.error) throw new Error(result.error.message ?? 'Could not sign out.');
  await clearAccountCache();
  setTheme('light');
  location.assign('/');
}
