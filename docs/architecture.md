# ArynoDraw implementation design

## 1. System architecture

```mermaid
flowchart LR
  Browser["Browser · Next.js UI · React Konva · Yjs"] <--> Edge["TLS reverse proxy"]
  Browser <--> IDB["IndexedDB · per-account board cache"]
  Edge --> Web["Next.js · Bun"]
  Edge --> API1["Elysia · Bun replica A"]
  Edge --> API2["Elysia · Bun replica B"]
  API1 <--> DB["PostgreSQL · Prisma · Better Auth"]
  API2 <--> DB
  API1 <--> Redis["Redis · room updates and awareness"]
  API2 <--> Redis
  API1 -.-> Mail["Email delivery"]
  API2 -.-> Mail
```

The REST API owns accounts, metadata, permissions, assets, and versions. Each socket is admitted with a Better Auth session and a current board role. PostgreSQL is authoritative for committed changes. Redis publishes room events across replicas. Browsers cache Yjs documents and their last known access in IndexedDB, then reauthenticate before uploading offline changes.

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

Bun Workspaces link local packages. Turborepo orchestrates build, lint, and type checks.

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
  USER ||--o{ WHITEBOARD_VERSION : records
  VERIFICATION {
    string id PK
    string identifier
    string value
    datetime expiresAt
  }
```

Board membership and stars have composite keys. A board has a monotonically increasing revision. Journal entries are unique by board and revision. Snapshots record the revision they cover. One PostgreSQL row lock per board serializes authorized document writes, access changes, restores, and compaction. A read reconstructs a document from a consistent snapshot and its later journal entries. Whiteboard deletion is soft. Invitation secrets are stored as digests with optional email binding, expiry, and revocation.

## 4. WebSocket communication

Clients connect to `/ws/boards/:boardId`. The server checks the Origin, session, and role before upgrading. Binary frames start with a lib0 varuint message kind.

| Kind | Direction | Payload |
| --- | --- | --- |
| 0 | Both | Yjs sync envelope. The client requests missing server changes with SyncStep1. An editor can submit missing offline changes after receiving the server vector. |
| 1 | Both | Yjs awareness envelope. The server sanitizes cursor, selection, and tool data, then supplies identity from the authenticated session. |
| 2 | Client → server | Submission sequence followed by a length-prefixed Yjs update. |
| 3 | Client → server | Submission sequence, fragment index, final-fragment flag, and a length-prefixed update fragment. |
| Text | Server → client | JSON `ready`, `received`, `saved`, `permission`, `error`, or `ping` events. |
| Text | Client → server | JSON `pong` heartbeat response. |

The server sends the current role and vector during the handshake. It acknowledges receipt before attempting a write and sends `saved` after the database commits. Reconnecting editors compute a new delta from the server vector. Revoked users lose write access immediately at the durable boundary. A slow socket reconnects and catches up from its vector. Redis events are room-scoped and origin-tagged. Periodic database reconciliation repairs missed Redis events.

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
