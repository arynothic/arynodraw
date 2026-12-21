# ArynoDraw

ArynoDraw is a Bun-based collaborative whiteboard for sketching, diagramming, and planning. The editor uses a custom React Konva canvas with world coordinates and a Yjs document shared across browsers. PostgreSQL stores committed edits and Redis coordinates live rooms across backend replicas.

Start with the [team guide](docs/documentation.md) for a walkthrough of the codebase, collaboration flow, setup, and maintenance. The [architecture and implementation roadmap](docs/architecture.md) include the system diagram, database ER diagram, and design decisions. The [verification log](docs/verification.md) records checks and blockers.

## Features

- Try drawing on the interactive system map before signing in. The app opens in a charcoal and blue theme and also offers Light mode.
- Draw and arrange shapes, arrows, freehand strokes, text, sticky notes, and images. Move, resize, rotate, group, lock, align, distribute, and reorder elements.
- Start from editable templates and find boards under Recent, My whiteboards, Shared with me, Starred, Archive, or Trash.
- Invite collaborators by email or link. Assign viewer or editor access, revoke invitations, or remove collaborators.
- Collaborate with live cursors, selection outlines, shared text, and individual undo histories. Continue working on a cached board when the network drops.
- Create named checkpoints, preview older versions, and restore a checkpoint as a new change. Export to PNG, SVG, PDF, or editable JSON.
- Register with email and password or sign in with Google when configured. Manage email verification, password resets, display name, avatar URL, and appearance.

## Technology

| Layer | Technology and purpose |
| --- | --- |
| Web | Next.js App Router and React for routes and UI. Tailwind CSS and shadcn/ui-style controls with Radix, Lucide icons, and Motion (Framer Motion) for short transitions and the SVG preview. |
| Editor | React Konva for layered rendering and transforms. Rough.js for seeded sketch strokes. Zustand holds the current tool, camera, and selection. |
| API and transport | Bun runs both apps. Elysia validates REST requests and serves WebSocket upgrades through Bun. Eden infers types for board reads and creation. |
| Collaboration | WebSockets carry binary Yjs updates and ephemeral awareness. Yjs types merge disjoint edits and preserve text insertions. IndexedDB holds cached documents and offline edits. |
| Storage and replication | PostgreSQL supplies transactions and durable binary storage through Prisma. Redis Pub/Sub gives other replicas a low-latency update signal and carries awareness. |
| Identity and tooling | Better Auth manages identities and sessions. Bun Workspaces and Turborepo organize packages. Bun Test, Playwright, Docker Compose, and GitHub Actions cover verification and delivery. |

## Local development

Install Bun 1.5 and Docker Compose. PostgreSQL 17 and Redis 7.4 can run in Docker or be provided by existing local instances.

```sh
cp .env.example .env
bun -e 'console.log(Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex"))'
```

Paste the generated value into `BETTER_AUTH_SECRET` in `.env`.

```sh
bun install
docker compose up -d --wait postgres redis
bun run db:generate
bun run db:migrate
bun run dev
```

Open `http://localhost:3000`. The API runs on port `4000`. The OpenAPI UI is at `/api/openapi` and readiness is at `/api/health`.

Development email links appear in the server log with `DEV_LOG_MAIL=true`. Follow the verification link to finish registering. `REQUIRE_EMAIL_VERIFICATION=false` is available for local integration tests. For Google sign-in, provide both Google credentials and register `<BETTER_AUTH_URL>/api/auth/callback/google` as the callback URL.

Run `bun --bun prisma migrate dev --schema packages/database/prisma/schema.prisma --name change_description` for a local schema change. Apply checked-in migrations with `bun run db:migrate`. Regenerate the Prisma client with `bun run db:generate`.

### Environment

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection URI for Bun and Prisma. |
| `REDIS_URL` | Redis URI shared by backend replicas. |
| `BETTER_AUTH_SECRET` | Private random secret of at least 32 characters, shared by replicas. |
| `BETTER_AUTH_URL` | Public origin used by auth endpoints and callbacks when running the API directly. Compose uses its public web origin. |
| `WEB_ORIGIN` | Public browser origin allowed for REST and socket requests. |
| `NEXT_PUBLIC_API_URL` | Browser API origin in a split deployment. Empty uses the website origin. Set at web build time. |
| `API_PROXY_TARGET` | Internal API origin for optional Next.js rewrites of `/api` and `/ws`. Set at web build time. Local Compose sets it to `http://server:4000`. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional Google OAuth credentials. |
| `RESEND_API_KEY`, `MAIL_FROM` | Email provider key and verified sender. Required in production. |
| `DEV_LOG_MAIL` | Print email links and addresses locally when no provider is configured. |
| `DEV_DEMO_LOGIN` | Set to `true` to offer a test account on the local login page when email verification is disabled and development mail logging is enabled. |
| `REQUIRE_EMAIL_VERIFICATION` | Set to `false` for development tests. Production enforces verification. |
| `PORT` | Bun backend port, default `4000`. |
| `SERVER_ENV` | Backend `NODE_ENV` in the base Compose stack, default `development`. The production overlay sets `production`. |
| `TRUST_PROXY` | Set to `true` when the API is reachable only through the supplied proxy, which sets `X-Real-IP`. |
| `PUBLIC_HOST` | DNS name for the production Caddy proxy and public HTTPS origin. |
| `POSTGRES_PASSWORD` | Docker Compose database password. |
| `COMPOSE_DATABASE_URL`, `COMPOSE_REDIS_URL` | Internal connection URIs for Compose. Set the database URI alongside a custom database password. |

### Bun compatibility

`bun --bun next` runs Next development, builds, and production startup. Bun runs the Prisma CLI, tests, and Elysia backend. Prisma and Next ship platform-specific binaries. The Prisma 6 migration-diff diagnostic used Node when the Bun invocation produced no SQL. Client generation was verified with Bun. Playwright requires a browser executable and OS libraries. GitHub Actions executes its JavaScript actions on the runner’s Node runtime. The application containers use Bun images.

The registry was inaccessible during implementation, so a generated `bun.lock` is currently missing. Docker and CI use a frozen install when the file is present. A networked run of `bun install` creates the lockfile, and CI publishes it as an artifact.

## Data and WebSocket behavior

Each board keeps metadata, owner, members, stars, access links, assets, a journal, and a compacted snapshot in PostgreSQL. Better Auth has separate account, session, and verification tables. See the [system and ER diagrams](docs/architecture.md).

The authenticated endpoint is `/ws/boards/:boardId`. Binary frames use lib0 varuint fields and length-prefixed payloads.

| Kind | Sender | Payload |
| --- | --- | --- |
| `0` | Both | Yjs SyncStep1 for state vectors. The server sends SyncStep2 and incremental SyncUpdate messages. |
| `1` | Both | Yjs awareness carries cursor, selection, tool, and movement preview data. The server assigns presence identity. |
| `2` | Editor | Sequence number and Yjs update. |
| `3` | Editor | Sequence number, zero-based part number, final-part flag, and Yjs update fragment. |
| JSON | Server | `ready`, `permission`, `received`, `saved`, `ping`, and `error`. |
| JSON | Browser | `pong` in response to `ping`. |

On reconnect, an editor submits a state-vector diff. The server checks the session and role inside the locked board transaction, validates the candidate document and asset references, and commits before acknowledging `saved`. `received` confirms delivery while the save is still pending. Every 50 revisions, a transaction writes a snapshot, creates an automatic checkpoint, and removes journal entries covered by the snapshot. A restarted replica reads the snapshot and later updates.

Element fields merge independently in nested Y.Map values. Text uses Y.Text. An element remains hidden while a deletion operation refers to it, including when one of two concurrent deletions is undone. Equal z-values sort by element ID. A restore makes a new change against the current Y.Doc and requires the revision to match the preview. An audit record links the restore to its source checkpoint.

After a commit, the replica publishes a room notification. Other replicas read committed revisions and broadcast missing document updates to their clients. Redis carries ephemeral awareness, and periodic database reconciliation repairs missed publications. Reconnecting browsers reauthenticate. The database permission check prevents revoked editors from saving offline edits. A downgraded browser reloads its viewer document.

## Docker deployment

Set `BETTER_AUTH_SECRET` in `.env` and run the full local stack. The build installs dependencies inside the images.

```sh
docker compose up --build
```

The migration service runs before the backend starts. Open `http://localhost:3000` and check `http://localhost:3000/api/health` once the containers are up. Local Compose forwards `/api/*` and `/ws/*` from Next.js to `server:4000`. Port 4000 remains available on the host for direct API diagnostics. `docker compose ps -a` shows the completed migration service and health status. Compose keeps PostgreSQL data in the `pgdata` volume. For the production overlay, configure DNS and set `PUBLIC_HOST`, a database password and matching internal URI, the auth secret, and email provider settings.

With the local stack running, `docker compose up -d --build web` rebuilds the frontend for UI changes.

Starting only `web` serves the public drawing preview. To create a saved whiteboard, start the full stack and sign in. For local test accounts, set `REQUIRE_EMAIL_VERIFICATION=false` in `.env` and keep `DEV_LOG_MAIL=true` so you can register without a mail provider. If sign-in reports a connection problem, check `curl -fsS http://localhost:3000/api/health` and run `docker compose logs --tail=50 migrate server web` if the check fails.

To display the dummy credentials and create the account on first use, also set `DEV_DEMO_LOGIN=true` and leave `RESEND_API_KEY` empty. Rebuild and open the local sign-in page, then click **Use test account**. The shortcut uses the ordinary registration and sign-in routes and is available only with loopback web and auth origins in a development environment.

```sh
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```

Caddy terminates TLS and routes `/api/*` and `/ws/*` to Elysia. PostgreSQL, Redis, and the backend are reachable on the container network. Deploy the Bun backend image independently using the same database, Redis, and auth configuration across replicas. PostgreSQL backups should include the assets table.

## Tests and screenshots

```sh
bun run lint
bun run typecheck
bun run test
RUN_INTEGRATION=1 bun run test
export NEXT_PUBLIC_API_URL="" API_PROXY_TARGET=http://127.0.0.1:4000
bun run build
bun --bun playwright install chromium firefox
bun run test:e2e
```

The database-backed Bun suite creates accounts and exercises WebSocket authorization, cross-replica sync, durable acknowledgements, reconnection, restart recovery, and permission changes. The Playwright suite opens Chromium and Firefox sessions to exercise drawing, movement, undo and redo, convergent edits, and offline replay. Keep PostgreSQL and Redis running. Stop any existing app servers on ports 3000 and 4000 so Playwright starts the built web app and its test API. The service worker for offline reloads registers in production web builds.

Set `SCREENSHOTS=1` when running Playwright to capture the landing page, dashboard, and editor under `docs/screenshots/`. CI uploads the captures as artifacts when the browser tests run. The implementation sandbox restricted Chromium startup, so the captures are pending.

```sh
LOAD_BOARD_ID="your-board-uuid" LOAD_SESSION_COOKIE="your-test-cookie" bun run load
```

Use an expendable board and a test session. `LOAD_CONNECTIONS`, `LOAD_ROUNDS`, and `LOAD_API_URL` configure the run. `LOAD_WRITE=1` enables durable-save timings and creates rectangles. The script reports measured handshake, state-vector, and save latency percentiles and load-client CPU and memory. Use `docker stats` to sample backend CPU and memory. Capacity and latency figures have yet to be measured.

## Trade-offs and remaining work

- PostgreSQL row locks serialize writes within a board. Independent boards progress concurrently. Validation loads a candidate document before each save, prioritizing correctness over writes per second.
- A board is capped at 5,000 stored elements and 8 MiB of encoded Yjs state. Deleted structures count toward storage limits. Named checkpoints and restore audits share a 100-record limit. Automatic checkpoint retention keeps 20 unlinked records.
- PNG and JPEG images have a 5 MiB asset limit. PostgreSQL stores private image bytes. A private object-store adapter and offline image caching are possible follow-ups.
- The local API rate limiter is per replica. Shared quotas can run at ingress. Redis is configured as a standalone service endpoint.
- Dragging and transforms send lightweight preview outlines through awareness and commit finalized geometry. Text edits flush in small batches. Individual remote text caret indicators remain a possible follow-up.
- The templates are editable starter diagrams. PDF export rasterizes the board. SVG preserves vectors and embeds uploaded images.
- A local Compose build and API readiness check passed. Browser and database integration test results are still pending. See the [verification log](docs/verification.md).

## Maintaining the documentation

Update [architecture.md](docs/architecture.md) when the room protocol, CRDT schema, persistence, or trust boundaries change. Update this README for environment variables, startup commands, user workflows, and operational limits. Record actual checks and blockers in [verification.md](docs/verification.md), and regenerate screenshots when the editor or dashboard layout changes.
