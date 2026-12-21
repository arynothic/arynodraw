'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { Button, Input } from '@aryno/ui';
import * as m from 'motion/react-m';
import { Brand } from '@/components/brand';
import { authClient, request } from '@/lib/api';
import { setTheme } from '@/components/theme';
import { clearAccountCache } from '@/lib/offline';

type Mode = 'login' | 'register' | 'forgot' | 'reset';
type DemoAccount = { email: string; password: string };
const connectionError = 'Could not reach ArynoDraw. Check that the API is running, then try again.';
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

function authError(error: { status?: number; message?: string }, fallback: string) {
  return new Error(error.status === 0 || (error.status ?? 0) >= 500 ? connectionError : error.message || fallback);
}

function errorMessage(error: unknown, fallback: string) {
  if (error instanceof TypeError) return connectionError;
  return (error instanceof Error && error.message) || fallback;
}

export function Account({ mode }: { mode: Mode }) {
  const router = useRouter();
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [google, setGoogle] = useState(false);
  const [demo, setDemo] = useState<DemoAccount | null>(null);
  const [email, setEmail] = useState('');
  const [verificationEmail, setVerificationEmail] = useState('');
  const [heading, description, action] = labels[mode];
  useEffect(() => { if (mode === 'login' || mode === 'register') {
    void request<{ google: boolean; demo: DemoAccount | null }>('/auth-options').then((data) => {
      setGoogle(data.google);
      setDemo(data.demo);
    }).catch(() => undefined);
  } }, [mode]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError(''); setMessage(''); setVerificationEmail('');
    const data = new FormData(event.currentTarget);
    const password = String(data.get('password') ?? '');
    try {
      if (mode === 'login') {
        const result = await authClient.signIn.email({ email, password, callbackURL: new URL(nextPage(), location.origin).href });
        if (result.error) {
          if (result.error.code === 'EMAIL_NOT_VERIFIED') setVerificationEmail(email);
          throw authError(result.error, 'Sign-in failed.');
        }
        router.replace(nextPage());
      } else if (mode === 'register') {
        const result = await authClient.signUp.email({ name: String(data.get('name')), email, password,
          callbackURL: new URL(nextPage(), location.origin).href });
        if (result.error) throw authError(result.error, 'Could not create your account.');
        if (result.data?.token) router.replace(nextPage());
        else {
          setVerificationEmail(email);
          setMessage('Check your email to verify your account.');
        }
      } else if (mode === 'forgot') {
        const result = await authClient.requestPasswordReset({ email, redirectTo: new URL('/reset', location.origin).href });
        if (result.error) throw authError(result.error, 'Could not request a password reset.');
        setMessage('If an account exists, a reset link is on its way.');
      } else {
        const token = new URLSearchParams(location.search).get('token');
        if (!token) throw new Error('Open the reset link from your email.');
        const result = await authClient.resetPassword({ token, newPassword: password });
        if (result.error) throw authError(result.error, 'Could not reset your password.');
        router.replace('/login');
      }
    } catch (err) { setError(errorMessage(err, 'The request failed.')); }
    finally { setBusy(false); }
  }
  async function resend() {
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await authClient.sendVerificationEmail({ email: verificationEmail, callbackURL: new URL(nextPage(), location.origin).href });
      if (result.error) throw authError(result.error, 'Could not send the email.');
      setMessage('Check your email for a new verification link.');
    } catch (err) { setError(errorMessage(err, 'Could not send the email.')); }
    finally { setBusy(false); }
  }

  async function useDemoAccount(credentials: DemoAccount) {
    setBusy(true); setError(''); setMessage(''); setVerificationEmail('');
    try {
      const callbackURL = new URL(nextPage(), location.origin).href;
      const result = await authClient.signIn.email({ ...credentials, callbackURL });
      if (result.error) {
        if (result.error.status !== 401) throw authError(result.error, 'Could not sign in to the test account.');
        const created = await authClient.signUp.email({ ...credentials, name: 'ArynoDraw Demo', callbackURL });
        if (created.error) throw authError(created.error, 'Could not create the test account.');
        if (!created.data?.token) throw new Error('Could not start the test account session.');
      }
      router.replace(nextPage());
    } catch (err) { setError(errorMessage(err, 'Could not sign in to the test account.')); }
    finally { setBusy(false); }
  }

  return <main className="account-page">
    <div className="account-nav"><Brand /><Link href="/"><ArrowLeft size={15} /> Back to home</Link></div>
    <m.section className="account-card" initial={{ opacity: .9, y: 4 }} animate={{ opacity: 1, y: 0 }}
      transition={{ duration: .18, ease: 'easeOut' }}><h1>{heading}</h1><p>{description}</p>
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
          if (result.error) throw authError(result.error, 'Google sign-in failed.');
        } catch (err) { setError(errorMessage(err, 'Google sign-in failed.')); }
      }}>Continue with Google</Button>}
      {mode === 'login' && demo && <section className="mt-5 grid gap-3 rounded-lg bg-field p-3" aria-label="Local test account">
        <h2 className="text-sm font-semibold">Local test account</h2>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
          <dt className="text-muted-foreground">Email</dt><dd className="break-all font-mono">{demo.email}</dd>
          <dt className="text-muted-foreground">Password</dt><dd className="break-all font-mono">{demo.password}</dd>
        </dl>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void useDemoAccount(demo)}>Use test account</Button>
      </section>}
      {verificationEmail && verificationEmail === email &&
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => void resend()}>Resend verification email</Button>}
      <div className="account-switch">{mode === 'login' ? <>New here? <Link href="/register">Create an account</Link></>
        : <Link href="/login">Back to sign in</Link>}</div>
    </m.section>
  </main>;
}

export async function logOut() {
  const result = await authClient.signOut();
  if (result.error) throw new Error(result.error.message ?? 'Could not sign out.');
  await clearAccountCache();
  setTheme('dark');
  location.assign('/');
}
