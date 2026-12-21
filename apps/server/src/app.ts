import { Elysia } from 'elysia';
import { cors } from '@elysiajs/cors';
import { openapi } from '@elysiajs/openapi';
import { auth, authOrigin, webOrigin } from '@aryno/auth';
import { APIError, originAllowed } from './middleware/access';
import { apiRoutes } from './routes/api';
import { socketRoutes } from './websocket/routes';

const requests = new Map<string, { remaining: number; until: number }>();
const started = new WeakMap<Request, number>();
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of requests) if (entry.until < now) requests.delete(key);
}, 60000).unref();

export const app = new Elysia({
  serve: { maxRequestBodySize: 6 * 1024 * 1024 },
  websocket: { maxPayloadLength: 525000, idleTimeout: 60, backpressureLimit: 9 * 1024 * 1024, closeOnBackpressureLimit: true },
})
  .use(cors({ origin: [...new Set([webOrigin, authOrigin])], credentials: true, methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'] }))
  .onRequest(({ request, server }) => {
    started.set(request, performance.now());
    const origin = request.headers.get('origin');
    if (origin && !originAllowed(origin)) throw new APIError(403, 'Origin is not allowed.');
    const address = (process.env.TRUST_PROXY === 'true' && request.headers.get('x-real-ip')) || server?.requestIP(request)?.address || 'local';
    const bucket = requests.get(address);
    const now = Date.now();
    if (!bucket || bucket.until < now) {
      if (requests.size >= 10000 && !bucket) throw new APIError(429, 'Too many requests.');
      requests.set(address, { remaining: 299, until: now + 60000 });
    } else if (--bucket.remaining < 0) throw new APIError(429, 'Too many requests.');
  })
  .onAfterResponse(({ request, set }) => {
    const url = new URL(request.url);
    console.info(JSON.stringify({ event: 'request', method: request.method, path: url.pathname,
      status: set.status ?? 200, ms: Math.round(performance.now() - (started.get(request) ?? performance.now())) }));
  })
  .onError(({ code, error, status }) => {
    if (error instanceof APIError) return status(error.status, { error: { message: error.message } });
    if (code === 'VALIDATION' || code === 'PARSE') return status(400, { error: { message: 'Request validation failed.' } });
    if (code === 'NOT_FOUND') return status(404, { error: { message: 'Endpoint not found.' } });
    console.error(JSON.stringify({ event: 'server_error', code, kind: error instanceof Error ? error.name : typeof error }));
    return status(500, { error: { message: 'An internal error occurred.' } });
  })
  .use(openapi({ path: '/api/openapi', documentation: { info: { title: 'ArynoDraw API', version: '1.0.0' } } }))
  .all('/api/auth/*', ({ request }) => auth.handler(request), { detail: { hide: true } })
  .use(apiRoutes)
  .use(socketRoutes);
export type App = typeof app;
