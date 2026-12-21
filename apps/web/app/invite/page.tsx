'use client';

import { useEffect, useState } from 'react';
import { Button } from '@aryno/ui';
import { Brand } from '@/components/brand';
import { boardHref, json, request, RequestError } from '@/lib/api';

export default function InvitePage() {
  const [message, setMessage] = useState('Accept an invitation to join a shared whiteboard.');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (location.hash) {
      sessionStorage.setItem('aryno:invite', location.hash.slice(1));
      history.replaceState(null, '', '/invite');
    }
  }, []);
  return <main className="account-page"><div className="account-nav"><Brand /></div>
    <section className="account-card"><h1>Whiteboard invitation</h1><p role="status">{message}</p>
      <Button disabled={busy} onClick={async () => {
        setBusy(true);
        try {
          const token = sessionStorage.getItem('aryno:invite');
          if (!token) throw new Error('Open the original invitation link to continue.');
          const result = await request<{ boardId: string }>('/invitations/accept', json('POST', { token }));
          sessionStorage.removeItem('aryno:invite'); location.assign(boardHref(result.boardId));
        } catch (err) {
          if (err instanceof RequestError && err.status === 401) location.assign('/login?next=/invite');
          else setMessage(err instanceof Error ? err.message : 'Could not accept the invitation.');
        } finally { setBusy(false); }
      }}>Join whiteboard</Button>
    </section></main>;
}
