import { treaty } from '@elysiajs/eden';
import { createAuthClient } from 'better-auth/react';
import type { App } from '@aryno/server';
import type { BoardIdentity } from '@aryno/types';

export const apiOrigin = () => process.env.NEXT_PUBLIC_API_URL || (typeof window === 'undefined' ? 'http://localhost:3000' : window.location.origin);
export const authClient = createAuthClient({ baseURL: apiOrigin(), fetchOptions: { credentials: 'include' } });
export const api = () => treaty<App>(apiOrigin(), { fetch: { credentials: 'include', cache: 'no-store' } });
export class RequestError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (typeof options.body === 'string') headers.set('content-type', 'application/json');
  const response = await fetch(new URL('/api' + path, apiOrigin()), {
    ...options, headers, credentials: 'include', cache: 'no-store',
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new RequestError(response.status, data?.error?.message ?? 'The request failed.');
  return data as T;
}
export async function fetchBoard(id: string): Promise<BoardIdentity> {
  const { data, error } = await api().api.boards({ id }).get();
  if (error || !data) throw new RequestError(Number(error?.status ?? 500), 'This whiteboard is unavailable.');
  return data as BoardIdentity;
}
export function boardHref(id: string) { return `/board?id=${encodeURIComponent(id)}`; }
export const json = (method: string, data: unknown): RequestInit => ({ method, body: JSON.stringify(data) });
export const assetUrl = (boardId: string, assetId: string) => new URL(`/api/boards/${boardId}/assets/${assetId}`, apiOrigin()).href;
