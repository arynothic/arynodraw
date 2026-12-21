# ArynoDraw implementation design

## 1. System architecture

```mermaid
flowchart LR
  Browser["Browser · Next.js UI · React Konva · Yjs"] <--> Edge["TLS reverse proxy"]
  Browser <--> IDB["IndexedDB · board documents"]
  Browser <--> LocalStore["Local storage · last known board access"]
  Edge --> Web["Next.js · Bun"]
  Edge --> API1["Elysia · Bun replica A"]
  Edge --> API2["Elysia · Bun replica B"]
  API1 <--> DB["PostgreSQL · Prisma · Better Auth"]
  API2 <--> DB
  API1 <--> Redis["Redis · room notifications and awareness"]
  API2 <--> Redis
  API1 -.-> Mail["Email delivery"]
  API2 -.-> Mail
```

The REST API owns accounts, metadata, permissions, assets, and versions. Each socket is admitted with a Better Auth session and a current board role. PostgreSQL is authoritative for committed changes. Redis publishes revision and access notifications and relays awareness across replicas. The standard Compose stack runs one API instance. The diagram shows how multiple instances can share PostgreSQL and Redis.

IndexedDB caches Yjs documents per account and board. A viewer uses a separate cache from a board editor or owner, so a downgrade opens the viewer document without replaying local edits. The browser stores the last known role with cached board metadata in local storage and reauthenticates before uploading offline changes. Production web builds register a service worker to cache the editor shell for offline reloads.

## 2. Monorepo structure

```text
apps/
  web/        app, components, features, hooks, stores, lib, public
  server/     src/routes, controllers, services, middleware, websocket,
              collaboration, rooms, tests
packages/
  auth/       Better Auth and email delivery
  database/   Prisma schema, migrations, and client
  types/      shared domain models
  validation/ runtime schemas
  collaboration/ document operations, protocol, and templates
  config/     shared TypeScript configuration
  ui/         shared shadcn/ui components
```

Bun Workspaces link local packages. Turborepo runs development, build, and type-check tasks. The root lint script runs ESLint directly.

## 3. Database schema

```mermaid
erDiagram
  USER ||--o{ ACCOUNT : signs_in_with
  USER ||--o{ SESSION : holds
  USER ||--o{ WHITEBOARD : owns
  USER ||--o{ WHITEBOARD_MEMBER : participates
  USER ||--o{ STARRED_WHITEBOARD : stars
  USER ||--o| USER_PREFERENCE : configures
  WHITEBOARD ||--o{ WHITEBOARD_MEMBER : authorizes
  WHITEBOARD ||--o{ WHITEBOARD_INVITATION : grants
  WHITEBOARD ||--o{ WHITEBOARD_UPDATE : journals
  WHITEBOARD ||--o| WHITEBOARD_SNAPSHOT : compacts
  WHITEBOARD ||--o{ WHITEBOARD_VERSION : checkpoints
  WHITEBOARD ||--o{ WHITEBOARD_ASSET : contains
  WHITEBOARD ||--o{ STARRED_WHITEBOARD : receives
  USER ||--o{ WHITEBOARD_INVITATION : issues
  USER |o--o{ WHITEBOARD_VERSION : records
  WHITEBOARD_VERSION |o--o{ WHITEBOARD_VERSION : source_for
  VERIFICATION {
    string id PK
    string identifier
    string value
    datetime expiresAt
  }
```

Board membership and stars have composite keys. A board has a monotonically increasing revision. Journal entries are unique by board and revision. One PostgreSQL row lock per board serializes authorized document writes, access changes, restores, and compaction. Every 50 revisions, the write transaction creates an automatic checkpoint, updates the snapshot, and removes covered journal entries. A read reconstructs a document from a consistent snapshot and its later journal entries. Whiteboard deletion is soft. Invitation secrets are stored as digests with optional email binding, expiry, and revocation. [Prisma schema](../packages/database/prisma/schema.prisma)

## 4. WebSocket communication

Clients connect to `/ws/boards/:boardId`. The server checks the Origin, session, and role before upgrading. Binary frames start with a lib0 varuint message kind.

| Kind | Direction | Payload |
| --- | --- | --- |
| 0 | Both | Yjs SyncStep1 carries state vectors. The server replies with SyncStep2 and sends committed changes using SyncUpdate. |
| 1 | Both | Yjs awareness envelope. The server validates cursor, selection, tool, and movement preview data and supplies identity from the authenticated session. |
| 2 | Client → server | Submission sequence followed by a length-prefixed Yjs update. |
| 3 | Client → server | Submission sequence, fragment index, final-fragment flag, and a length-prefixed update fragment. |
| Text | Server → client | JSON `ready`, `received`, `saved`, `permission`, `error`, or `ping` events. |
| Text | Client → server | JSON `pong` heartbeat response. |

The server sends the current role and state vector during the handshake. A reconnecting editor computes a delta from that vector. Each client can have one submission in flight. The client splits larger updates into fragments of at most 512 KiB, with an 8 MiB maximum per submission. The server sends `received` after it has the whole submission and `saved` after the database commits. The write transaction checks the current role before applying the update.

An active room rechecks access and the latest committed revision every five seconds. Redis notifications trigger an immediate check and carry the sending replica’s ID. A slow socket can reconnect and fetch missed updates from its vector. The server sends a heartbeat every 15 seconds and closes sockets whose last response is more than 45 seconds old.

## 5. CRDT document structure

```text
Y.Doc
  elements: Y.Map<element ID, Y.Map<property, value | Y.Text>>
  deletions: Y.Map<deletion operation ID, element ID>
```

Independent fields merge independently. Text changes operate on Y.Text. Concurrent deletions each add a separate tombstone. An element stays hidden while any tombstone refers to it. Numeric z-order uses element ID as a stable tiebreaker. Local editing uses explicit transaction origins and a local-scoped Y.UndoManager. A version restore adds a new transaction to the current document, remaps recreated IDs, and records an audit entry. The restore rejects a stale expected revision so the user can review intervening edits.

## 6. Implementation roadmap

1. Foundation. Set up workspaces, Bun scripts, the Prisma schema, migrations, Elysia, and Better Auth. Check installation, migration, and an authentication round trip.
2. Management. Implement board CRUD, dashboard navigation, and the editor shell. Check permission-aware board creation and management.
3. Canvas. Implement drawing, tools, selection, and transforms. Test world coordinates and interactive behavior.
4. Collaboration. Add the WebSocket protocol, CRDT updates, and remote awareness. Test convergence with multiple clients.
5. Persistence and sharing. Add durable acknowledgements, compaction, invitation management, and undo. Test downgrades and recovery after restart.
6. Offline and scaling. Add IndexedDB, a cached editor shell, and Redis replicas. Test reconnect and cross-instance catch-up.
7. Editing workflows. Add history, templates, assets, export, import, and navigation aids. Test that exported and template elements remain editable.
8. Delivery. Add load tests, Docker, CI, and operating documentation. Run production builds and end-to-end checks when the runtime dependencies are available.

## References

- [Running Next.js with Bun](https://bun.sh/guides/ecosystem/nextjs)
- [Elysia WebSocket routes](https://elysiajs.com/patterns/websocket)
- [Prisma with Elysia](https://www.prisma.io/docs/guides/v7/frameworks/elysia)
- [Yjs sync and awareness protocol](https://github.com/yjs/y-protocols/blob/master/PROTOCOL.md)
- [Yjs offline support](https://docs.yjs.dev/getting-started/allowing-offline-editing)
- [Bun Redis client](https://bun.com/docs/runtime/redis)
