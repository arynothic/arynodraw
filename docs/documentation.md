# ArynoDraw team guide

ArynoDraw is a collaborative whiteboard. A user can create a board, draw on it, share it with another account, and continue editing through a network interruption. This guide follows those actions from the browser to the code that checks permissions, synchronizes changes, and saves them. You can start here without having worked on a real-time system before.

- Use the [README](../README.md) for the short setup instructions.
- Use the [architecture reference](architecture.md) for the system and database diagrams and the wire protocol.
- Use the [verification log](verification.md) to see which checks have actually run and which still need a working environment.

## Contents

1. [How the application fits together](#how-the-application-fits-together)
2. [Technology and source map](#technology-and-source-map)
3. [Accounts and access](#accounts-and-access)
4. [Boards and the editor](#boards-and-the-editor)
5. [How collaboration works](#how-collaboration-works)
6. [How the server saves boards](#how-the-server-saves-boards)
7. [Offline editing and multiple server instances](#offline-editing-and-multiple-server-instances)
8. [Assets, import, export, and version history](#assets-import-export-and-version-history)
9. [HTTP and WebSocket reference](#http-and-websocket-reference)
10. [Run the project](#run-the-project)
11. [Test and troubleshoot](#test-and-troubleshoot)
12. [Make and review a change](#make-and-review-a-change)

## How the application fits together

There are two application processes. **Next.js** serves the website and loads the editor in your browser. **Elysia** serves the API. The API checks who you are, reads the boards you can access, accepts edits, and saves them. Both application processes run on **Bun**. The interactive editor runs in your browser.

**PostgreSQL** is where saved boards, users, permissions, and uploaded images live. If the API process stops and starts again, it can reconstruct a board from this database. **Redis** sends notifications between running API processes and carries temporary presence data, such as another editor’s cursor. **IndexedDB** stores a copy of the board in the current browser so that the editor can keep working when its connection drops.

Suppose Ada creates a board and shares it with Ben. **Create board** sends an HTTP request to the API and stores a board record. When Ada opens the board, her browser establishes a **WebSocket**, a connection that stays open so either side can send messages. Her browser draws a rectangle immediately. It sends the edit to the API, which checks her permission and saves the update in PostgreSQL. Ben’s browser receives the saved change over its own WebSocket and draws the same rectangle.

```mermaid
flowchart LR
  Browser["Browser · pages and canvas"]
  Site["Next.js · serves the web app"]
  API["Elysia · accounts, boards, and live rooms"]
  DB["PostgreSQL · saved board data"]
  Redis["Redis · notifications and presence"]
  Local["Browser storage · offline copy"]

  Site -->|Pages and app code| Browser
  Browser <-->|HTTP and WebSocket| API
  Browser <--> Local
  API <--> DB
  API <--> Redis
```

A **monorepo** is one Git repository with several applications and packages. Keeping the editor, API, and shared board types together lets a team see both sides of a change in one review. There are two entry points to follow. The web app starts with pages under `apps/web/app`. The server starts in `apps/server/src/index.ts`, which listens on the configured port and handles shutdown. `app.ts` wires the API, authentication, WebSocket route, and middleware together. [Web routes](../apps/web/app) · [Server entry point](../apps/server/src/index.ts) · [API assembly](../apps/server/src/app.ts)

### Where a change belongs

| What changes | Authoritative location | Example |
| --- | --- | --- |
| The current editor view | Browser state in Zustand, with a few preferences in local storage | Zoom, camera, selected shape IDs, and active tool |
| Shared drawing content | The Yjs board document, with committed changes stored in PostgreSQL | A rectangle’s position, a sticky note’s text, or a deleted shape |
| Who is editing and what they are pointing at | Temporary WebSocket awareness state | Ben’s cursor, selection outline, and drag preview |
| Board metadata and access | PostgreSQL rows managed by the API | Board title, owner, membership, trash status, or star |
| Offline working copy | IndexedDB in the browser | Ada’s local document and edits awaiting a connection |

A few visible features cross these boundaries. Dragging a shape has a private draft on the current canvas, a temporary outline other users can see, and a saved position when the drag ends. Distinguishing those three states makes it easier to fix a laggy preview without changing how edits are saved.

## Technology and source map

| Technology | What it does here | Where to read the code |
| --- | --- | --- |
| Bun | Installs packages, runs scripts and tests, bundles the server, provides backend WebSockets and the Redis client, and hashes passwords using `Bun.password`. Next commands are explicitly launched with Bun. | [Root scripts](../package.json), [web scripts](../apps/web/package.json), [server scripts](../apps/server/package.json), [auth configuration](../packages/auth/index.ts) |
| Bun Workspaces and Turborepo | Workspaces resolve local `@aryno/*` imports. Turborepo runs development, build, and type-check tasks across the workspaces. ESLint runs directly from the root command. | [Workspaces](../package.json), [task configuration](../turbo.json), [lint rules](../eslint.config.mjs) |
| TypeScript | Describes the shapes of data while developing, such as board elements and server events. Elysia and Zod validate incoming data at runtime. | [Shared types](../packages/types/index.ts), [shared TypeScript settings](../packages/config/tsconfig.base.json) |
| Next.js and React | Next App Router maps folders to pages. React builds the dashboard, forms, editor controls, and canvas. | [Route directory](../apps/web/app), [dashboard](../apps/web/features/dashboard.tsx), [editor workspace](../apps/web/features/editor/workspace.tsx) |
| Tailwind CSS, shadcn-style components, Radix, and Lucide | Styles the UI, provides reusable controls, handles modal focus and dismissal, and supplies toolbar icons. Theme colors live in CSS variables. | [Styles and themes](../apps/web/app/globals.css), [shared UI](../packages/ui/index.tsx), [dialogs](../apps/web/components/dialog.tsx) |
| Motion (Framer Motion) | Adds short dialog and page transitions and traces the SVG connectors in the interactive landing preview. The app respects reduced-motion preferences. | [Motion provider](../apps/web/components/motion-provider.tsx), [interactive preview](../apps/web/features/landing-preview.tsx) |
| Zustand | Holds one browser’s editor UI settings. A camera change in one tab keeps the shared drawing unchanged. | [Editor store](../apps/web/stores/editor.ts) |
| Konva and React Konva | Place, draw, and select objects on layered HTML canvases. Konva’s transformer handles resize and rotation interactions. | [Canvas interaction](../apps/web/features/editor/canvas.tsx), [element renderer](../apps/web/features/editor/render.tsx) |
| Rough.js | Generates optional hand-drawn paths from a shape and its saved seed. | [Element renderer](../apps/web/features/editor/render.tsx), [export renderer](../apps/web/features/editor/transfer.ts) |
| Elysia and Eden Treaty | Elysia routes and validates API requests. Eden uses the server’s route types for operations such as board creation and lookup. Other browser calls use the shared `request()` wrapper. | [HTTP routes](../apps/server/src/routes/api.ts), [browser API client](../apps/web/lib/api.ts) |
| Better Auth and Resend | Better Auth manages email/password sign-in, session cookies, verification, password reset, and optional Google sign-in. The mail adapter sends messages through Resend or logs them during local development. | [Auth configuration](../packages/auth/index.ts), [mail adapter](../packages/auth/mail.ts) |
| PostgreSQL and Prisma | PostgreSQL stores committed data. Prisma supplies the schema, migrations, typed queries, and transactions that group related writes together. | [Schema](../packages/database/prisma/schema.prisma), [migrations](../packages/database/prisma/migrations), [client](../packages/database/index.ts) |
| Yjs, y-protocols, and lib0 | Yjs merges board edits from different browsers. y-protocols supplies document synchronization and presence messages. lib0 encodes the fields in the binary wire envelope. | [Shared document](../packages/collaboration/document.ts), [wire helpers](../packages/collaboration/protocol.ts), [room manager](../apps/server/src/rooms/manager.ts) |
| Zod | Checks data against the shared element schema. The backend uses it when validating a candidate document and the browser uses it when importing an export. | [Validation package](../packages/validation/index.ts) |
| IndexedDB, y-indexeddb, and service workers | IndexedDB stores document updates in the browser. y-indexeddb loads them into the Yjs document. A service worker gives a previously visited board a page to open during an outage. | [Browser provider](../apps/web/features/editor/provider.ts), [cache keys](../apps/web/lib/offline.ts), [service worker](../apps/web/public/sw.js) |
| Redis | Bun’s Redis client publishes room events and subscribes to events from other API instances. | [Room event bus](../apps/server/src/rooms/bus.ts) |
| pdf-lib | Builds a downloadable PDF from a raster image of the board. | [Export implementation](../apps/web/features/editor/transfer.ts) |
| Bun Test and Playwright | Bun Test covers focused logic and a service-backed integration suite. Playwright drives the browser flows. | [CRDT tests](../packages/collaboration/document.test.ts), [integration tests](../apps/server/tests/integration.test.ts), [browser tests](../e2e/whiteboard.spec.ts) |
| Docker, Docker Compose, Caddy, and GitHub Actions | Docker builds the web and API images. Compose runs local dependencies and the application stack. Caddy is the production HTTPS proxy. CI runs checks and builds the images. | [Dockerfile](../Dockerfile), [base Compose](../docker-compose.yml), [production overlay](../docker-compose.prod.yml), [Caddyfile](../Caddyfile), [CI](../.github/workflows/ci.yml) |

### Find a feature by its URL

| Page | Starting point | Implementation |
| --- | --- | --- |
| `/` | A public home page with a local drawing preview | [Landing page](../apps/web/app/page.tsx), [preview](../apps/web/features/landing-preview.tsx) |
| `/login`, `/register`, `/forgot`, `/reset` | Separate routes using one account form component | [Account forms](../apps/web/features/account.tsx) |
| `/dashboard` | Recent, owned, shared, starred, template, archived, and trashed views | [Dashboard](../apps/web/features/dashboard.tsx), [board queries](../apps/server/src/services/boards.ts) |
| `/board?id=<board-id>` | Loads the account, board metadata, and live editor | [Board page](../apps/web/app/board/page.tsx), [workspace](../apps/web/features/editor/workspace.tsx) |
| `/invite#<token>` | Opens an invitation and asks the current user to accept it | [Invitation page](../apps/web/app/invite/page.tsx), [sharing service](../apps/server/src/services/sharing.ts) |
| `/settings` | Changes profile information and preferences | [Settings page](../apps/web/features/settings.tsx), [profile controller](../apps/server/src/controllers/profile.ts) |

## Accounts and access

**Authentication** answers “Who is making this request?” **Authorization** answers “What can that person do to this board?” A user can be signed in and still lack access to a specific board. The browser hides or disables controls based on the current role, and the API checks the same restrictions whenever it reads or changes protected data.

### From sign-up to a session

1. The account form calls the Better Auth browser client in `apps/web/lib/api.ts`. With local Compose, it sends the request to the website origin at `http://localhost:3000`, and Next.js forwards it to the API. When you run both application processes directly with the sample `.env`, the browser sends API requests to `http://localhost:4000`.
2. Elysia routes `/api/auth/*` to Better Auth. Its Prisma adapter persists user, account, session, and verification data in PostgreSQL. The password configuration uses Bun’s Argon2id hashing and verification.
3. With email verification enabled, the user follows the verification link before continuing. `mail.ts` uses Resend when configured. Local development with `DEV_LOG_MAIL=true` prints the notification in the API log. The shared account form also supports resend, password reset, and Google sign-in when both OAuth credentials exist.
4. After sign-in, the browser sends the session cookie with API requests. The server uses that cookie to look up the session and account. `/api/users/me` returns the signed-in user and preferences. Logging out ends the session and clears the app’s cached board entries for the account. A password reset revokes existing sessions.
5. The WebSocket upgrade uses the same authenticated session. The server also checks the request origin and the user’s role on the requested board. Later document writes check the database again. [Browser client](../apps/web/lib/api.ts) · [Auth settings](../packages/auth/index.ts) · [Session and role checks](../apps/server/src/middleware/access.ts) · [WebSocket admission](../apps/server/src/websocket/routes.ts)

An **origin** is the combination of the URL scheme, host, and port. In a split setup, Elysia allows credentialed requests from the configured web and auth origins. The browser client uses `credentials: 'include'` for those requests. Local Compose puts web pages, sign-in, and board connections under one origin with Next.js rewrites. The production Caddy proxy provides the same browser-facing routing over HTTPS, and Better Auth enables secure cookies for an HTTPS auth URL. Use the configured `WEB_ORIGIN` throughout a local test so the page URL, allowed origins, and cookie host agree. [Application middleware](../apps/server/src/app.ts) · [Auth origins](../packages/auth/index.ts) · [Local rewrites](../apps/web/next.config.ts) · [Caddy routing](../Caddyfile)

For a local demo, enable `DEV_DEMO_LOGIN=true` with `REQUIRE_EMAIL_VERIFICATION=false` and `DEV_LOG_MAIL=true`. With loopback origins and no Resend API key, the sign-in screen displays the demo credentials and offers **Use test account**. This runs the same Better Auth sign-in and registration flows as the regular form. An existing test account retains its boards across restarts. [Demo account configuration](../packages/auth/index.ts) · [Account form](../apps/web/features/account.tsx)

### Board roles

| Action | Owner | Editor | Viewer |
| --- | --- | --- | --- |
| Open the board, view its shared drawing and version history, export it, or star it personally | Yes | Yes | Yes |
| Edit drawing elements, rename or duplicate the board, upload an image, or create and restore a checkpoint | Yes | Yes | No |
| Archive, trash, or restore a trashed board | Yes | No | No |
| Change link sharing, issue or revoke invitations, or change another member’s role | Yes | No | No |

The owner is stored on the `Whiteboard` row. `WhiteboardMember` links a guest account to a board with the editor or viewer role. `boardRole()` looks up those records and considers soft deletion. `requireRole()` applies a read, edit, or owner requirement. Board lookups return `404` to a user without access. A user with read access can receive `403` when attempting an edit-only action. Use these helpers when adding a route. [Permission helpers](../apps/server/src/middleware/access.ts)

### Sharing a board

The share dialog creates an invitation for a selected role. The API creates a random secret, saves a digest of it, and returns a link with the secret in the fragment after `#`. The invitation page keeps the token in session storage for the sign-in flow, then submits it to the API to accept the invitation. A link therefore grants a signed-in account a membership after the API approves the token.

An email-bound invitation requires a matching verified email and is consumed on acceptance by a guest. A reusable link requires link sharing to be enabled. Both forms expire after seven days. Revoking an invitation prevents future acceptance. To remove an account that already accepted the invitation, remove its member record from the share dialog. Changing or removing a membership publishes an access notification to active rooms. [Share dialog](../apps/web/features/editor/dialogs.tsx) · [Invitation route](../apps/web/app/invite/page.tsx) · [Sharing service](../apps/server/src/services/sharing.ts)

## Boards and the editor

### How the interface is styled

ArynoDraw starts in dark mode. The sun button switches to light mode, and the browser remembers the choice. The sign-in and account screens, board library, and editor all use the palette from `globals.css`. That file assigns colors according to their purpose. For example, `--canvas` is the board background, `--surface` is a card or sidebar, and `--panel` is a floating toolbar or dialog. Tailwind exposes the same colors to the shadcn-style controls in `packages/ui`. This keeps a button or field consistent when it appears on different screens. [Theme styles](../apps/web/app/globals.css) · [Theme control](../apps/web/components/theme.tsx) · [Shared controls](../packages/ui/index.tsx)

The editor canvas draws its own shapes through Konva, so the renderers also apply a display color for the default ink on dark backgrounds. The same rule keeps text legible while you edit it and when you preview a checkpoint or export with the dark appearance. The original color still lives on the element. Set a different stroke on the board if you want collaborators and exports to use that custom color. [Canvas interaction](../apps/web/features/editor/canvas.tsx) · [Element appearance](../apps/web/features/editor/appearance.ts) · [Export renderer](../apps/web/features/editor/transfer.ts)

The landing page uses a small interactive system map to let visitors try drawing, dragging, panning, and zooming before sign-in. Its three cards and connectors are ordinary React and SVG, and its drawing state is local to the preview. Motion gives the connectors a short trace animation when the preview comes into view. The full editor starts when you open a board from the dashboard. [Landing preview](../apps/web/features/landing-preview.tsx) · [Editor workspace](../apps/web/features/editor/workspace.tsx)

### Creating and opening a board

1. The dashboard’s **New whiteboard** action calls `POST /api/boards` with a title and, optionally, a template ID.
2. The handler reads the session. `createBoard()` initializes a Yjs document and optionally inserts starter elements from the selected template. It saves a `Whiteboard` row and a revision-zero `WhiteboardSnapshot`. The user who created the board becomes its owner.
3. The dashboard navigates to `/board?id=<board-id>`. `BoardRoute` validates the UUID, loads the current account and accessible board metadata, and starts a `BoardProvider`. The provider loads any available local copy and syncs with the API.
4. The board list and metadata requests return fields such as the title, owner, current role, and a small preview. The full drawing reaches the editor through the board’s WebSocket. `previewFor()` derives the dashboard thumbnail data from up to 24 visible elements. [Dashboard](../apps/web/features/dashboard.tsx) · [Board service](../apps/server/src/services/boards.ts) · [Board route and editor](../apps/web/features/editor/workspace.tsx) · [Preview generation](../apps/server/src/collaboration/persistence.ts)

A **star** belongs to the signed-in user, so different users can star the same board independently. **Archive** moves a board out of ordinary list results and into the owner’s archive. **Trash** sets a deletion timestamp and suspends access until the owner restores it. **Duplicate** creates a new board owned by the caller and copies the visible elements, assigns new IDs, and copies image data referenced by the new drawing. [Board service](../apps/server/src/services/boards.ts) · [Board database models](../packages/database/prisma/schema.prisma)

### What happens when you draw

The canvas has **world coordinates**, the shared positions of shapes, and **screen coordinates**, the pixel positions you see in a particular window. The editor’s camera converts between the two. For example, a shape with world `x = 100` appears at screen `x = 230` when the zoom is `2` and the camera offset is `30`. When you pan, only your camera moves. When you drag the shape in selection mode, its world coordinates change for everyone. [Coordinate helpers](../apps/web/features/editor/geometry.ts)

When you drag to create a rectangle, `canvas.tsx` converts pointer positions to world coordinates and keeps the in-progress rectangle in local component state. On release it calls the shared `insert()` operation. The provider notices the changed element and refreshes React’s visible element array. Konva draws the result. During a move or resize, collaborators can see small preview outlines through awareness. The final position or size goes into the board document. [Canvas interactions](../apps/web/features/editor/canvas.tsx) · [Board operations](../packages/collaboration/document.ts) · [React projection](../apps/web/features/editor/provider.ts)

`render.tsx` translates board elements into Konva shapes and paths. Rough.js uses the same saved seed for the same element so the sketch-style details stay consistent. The canvas skips most elements outside the visible area. It keeps presence overlays on a layer that does not catch pointer events. Arrow endpoints are computed from the current positions of the shapes they are attached to. Moving one shape naturally moves the rendered arrow endpoint without a separate arrow edit. [Element renderer](../apps/web/features/editor/render.tsx) · [Canvas layers](../apps/web/features/editor/canvas.tsx) · [Arrow geometry](../apps/web/features/editor/geometry.ts)

Use `workspace.tsx` for toolbar actions, keyboard shortcuts, and editor state wiring. Use `properties.tsx` for the selected element panel, `dialogs.tsx` for share, history, template, export, and help dialogs, and `geometry.ts` for math that can be tested without opening a browser. The landing-page preview has its own local implementation. Use a signed-in board to test the real save and collaboration path. [Workspace](../apps/web/features/editor/workspace.tsx) · [Properties panel](../apps/web/features/editor/properties.tsx) · [Dialogs](../apps/web/features/editor/dialogs.tsx) · [Landing preview](../apps/web/features/landing-preview.tsx)

## How collaboration works

### Why the drawing uses Yjs

When two users edit at the same time, one browser can have changes the other browser has yet to see. If each browser sent a replacement copy of the entire drawing, one replacement could overwrite an independent edit. Yjs is a **conflict-free replicated data type**, often shortened to **CRDT**. Here that means compatible edits from separate copies can be merged, and copies that receive the same updates converge on the same board.

For example, Ada moves a square and Ben changes its color while neither has received the other edit. The `x` and `fill` values live under separate keys in the same element’s Yjs map. Once they exchange updates, both browsers can show the moved square with Ben’s color. If both change the same field, Yjs resolves that conflict consistently. Text elements use `Y.Text` so the app can send character operations instead of overwriting the entire text value. [Yjs document model](../packages/collaboration/document.ts) · [Convergence tests](../packages/collaboration/document.test.ts)

The document has two top-level maps.

| Yjs structure | Contents and purpose |
| --- | --- |
| `elements` | A map from a stable element ID to a map of fields. Each element stores its geometry, styling, ordering and any type-specific fields such as text or an image ID. |
| `deletions` | A map from a deletion operation ID to the element ID it hides. An element stays hidden while any deletion entry refers to it. Undoing one of two independent deletions leaves the other deletion in place. |

The renderer sorts visible elements using the numeric `z` field and then the element ID for ties. `Y.UndoManager` tracks local edits only. Network updates refresh the drawing with the `NETWORK` origin, while local drawing actions use `LOCAL`. That is why pressing Undo should affect the current user’s edit history. [Types](../packages/types/index.ts) · [Ordering, deletion, and undo](../packages/collaboration/document.ts)

### What travels over the connection

A **state vector** is a compact description of which Yjs operations a copy has seen. The browser and server exchange these descriptions when joining a board or reconnecting. Each uses the other side’s vector to work out what to send. The result is a **delta**, the update needed to bring the other copy forward. A new browser may need almost the whole drawing. A browser that briefly disconnected usually needs only the edits it missed.

The same WebSocket also carries **awareness**, the cursor, selected items, active tool and previews. The server stamps identity from the authenticated session, validates the incoming presence payload, and assigns a presence ID for the connection. Presence can be refreshed or removed without creating a board revision. It lives in browser and room memory and can be relayed by Redis. [Client synchronization](../apps/web/features/editor/provider.ts) · [Room state and awareness](../apps/server/src/rooms/manager.ts) · [Wire encoding](../packages/collaboration/protocol.ts)

### Follow an edit from the canvas to another browser

```mermaid
sequenceDiagram
  participant A as Ada's browser
  participant S as Elysia API
  participant P as PostgreSQL
  participant B as Ben's browser

  A->>A: Apply edit to local Yjs document
  A->>S: Submit missing changes
  S-->>A: received
  S->>P: Check access and commit the update
  P-->>S: Transaction committed
  S-->>A: saved
  S-->>B: Send committed document update
  B->>B: Apply update and render the new shape
```

The provider batches changes over a short timer and allows one in-flight submission per browser. The API may broadcast the committed update to a peer independently of the sender’s acknowledgement. Both follow the database commit. The sender’s status changes from **Saving** to **Received · saving** to **All changes saved**. The provider can also show **All changes saved** when synchronization finds an empty delta. If newer local edits arrived while the previous save was pending, they stay queued. [Provider save states](../apps/web/features/editor/provider.ts) · [Room message handling](../apps/server/src/rooms/manager.ts)

## How the server saves boards

Each board has a **revision**, a counter for committed drawing changes. Each accepted update that changes the document advances the counter once. **Submission sequence numbers** identify one browser’s requests so it can match replies to the right save. **State vectors** identify Yjs operations. For instance, a browser’s first submission after opening a board can be sequence `1` while the resulting board revision is `137`.

### A journal and a snapshot

| PostgreSQL model | What it stores |
| --- | --- |
| `User`, `Account`, `Session`, `Verification` | Accounts, sign-in method details, live sessions, and verification records used by Better Auth |
| `Whiteboard` | The board’s owner, title, current revision, preview, link sharing setting, and archive and deletion timestamps |
| `WhiteboardMember` and `WhiteboardInvitation` | A collaborator’s current role and invitations that can grant a membership |
| `StarredWhiteboard` and `UserPreference` | Per-user stars and settings such as theme and snap to grid |
| `WhiteboardUpdate` | The binary Yjs change for one board revision. The board ID and revision form its key. |
| `WhiteboardSnapshot` | A compact starting copy of the Yjs document up to a stored revision |
| `WhiteboardVersion` | A checkpoint users can inspect or restore, including automatic history and restore records |
| `WhiteboardAsset` | A board-scoped image ID, MIME type, byte count, and image bytes |

The **journal** is the ordered group of `WhiteboardUpdate` records. A **snapshot** is a full encoded document at a known revision. Suppose the snapshot covers revision 50 and the board is at revision 53. `loadDocument()` applies the snapshot and then journal entries 51, 52, and 53. This is how a freshly started API recreates the drawing. Every 50 revisions, the API writes a new snapshot, keeps a separate automatic checkpoint for version history, and deletes the earlier journal rows now covered by that snapshot. The snapshot, journal changes, checkpoint, and board revision are written together. [Data models](../packages/database/prisma/schema.prisma) · [Persistence implementation](../apps/server/src/collaboration/persistence.ts)

### Why edits wait for a database transaction

A **transaction** groups database operations so they succeed or fail together. `withBoard()` starts one and locks the board row with `SELECT … FOR UPDATE`. If two API instances receive edits for the same board, one waits to enter while the other finishes. Writes to other boards can proceed independently. Permission changes and version restores take the same board lock, which lets the save check the user’s current role before applying the update.

`commitUpdate()` rechecks the database session and role, loads the latest document under that lock, and applies the incoming bytes to a temporary Yjs document. It validates the shape and size of the resulting document, checks that referenced images belong to the board, and captures the change produced by Yjs. An already-applied update can be acknowledged at the existing revision. A new change is recorded with the next revision and a refreshed dashboard preview. The socket handler sends `saved` after the transaction resolves. [Board lock](../apps/server/src/middleware/access.ts) · [Commit path](../apps/server/src/collaboration/persistence.ts) · [Document validation](../packages/collaboration/document.ts)

If the database saves an edit and the browser loses its connection before receiving the acknowledgement, the next state-vector exchange reconciles the two copies. If the transaction fails, the browser can retain the draft and retry, subject to the current permissions and document limits. This distinction matters when debugging. A shape appearing on the current canvas tells you the local edit worked. The save status and an independently opened session tell you whether others can recover the edit.

## Offline editing and multiple server instances

### Where offline data lives

| Browser storage | What ArynoDraw puts there |
| --- | --- |
| React state and Zustand | Current session’s interface and camera state |
| Local storage | The last signed-in account ID, cached board summaries and their last known roles, and local view preferences |
| IndexedDB | The Yjs drawing updates for an account and board, with different database names for editable and view-only copies |
| Cache Storage through the service worker | The production board and dashboard page shells and selected web assets needed to open them |

When the browser disconnects with an editable board open, it can still apply edits to its local Yjs document. If IndexedDB is available, y-indexeddb stores those changes. On a production web build, a registered service worker can also load a previously cached shell after a page reload. The browser needs to have opened the board online in that profile first. Uploaded images are served by the authenticated asset API and may be unavailable offline. Sending invitations, uploading images, restoring checkpoints, and changing board metadata need a reachable API. [Board provider](../apps/web/features/editor/provider.ts) · [Local storage helpers](../apps/web/lib/offline.ts) · [Service worker registration](../apps/web/components/bootstrap.tsx) · [Service worker cache](../apps/web/public/sw.js)

On reconnect the browser presents its session again and exchanges state vectors before submitting local changes. The room can report a new role to the browser. An editor downgraded to viewer opens the separate viewer cache. The editor cache is cleared on a downgrade, and the write transaction only accepts updates from a current editor or owner. Losing all access closes the connection and triggers local board cache cleanup. A cached role can describe what a user could do the last time the browser was online. The database role decides what can be committed now. [Role transitions](../apps/web/features/editor/workspace.tsx) · [Reconnect and cache cleanup](../apps/web/features/editor/provider.ts) · [Durable write authorization](../apps/server/src/collaboration/persistence.ts)

### Why Redis is involved

A **server instance**, also called a **replica**, is one running copy of the Elysia API. A **room** is that process’s in-memory collection of sockets and cached document state for a single board. The standard Compose setup runs one API instance. If a deployment runs two, Ada can be connected to one replica while Ben is connected to another.

Redis **publish/subscribe** delivers a message to listeners currently subscribed to a channel. Each active room subscribes to its own board channel. After an edit is committed, the writer sends a **revision notification**. The receiving room compares its state against the database, reads the missing committed changes, and broadcasts the delta to its browsers. Access changes publish an **access notification**. Temporary presence is sent through Redis as an event carrying the awareness payload. Origin IDs prevent the same replica from processing its own published message. [Redis bus](../apps/server/src/rooms/bus.ts) · [Room refresh](../apps/server/src/rooms/manager.ts)

Rooms on the same API instance share one Redis subscriber connection. Room cleanup waits for any pending subscription attempt and unregisters the listener only after Redis has accepted it. A room stops receiving events as soon as cleanup begins, even if Redis is reconnecting. The publisher drops events it cannot send during a disconnect, and the room refresh reads committed changes from PostgreSQL to recover missed notifications. [Redis bus](../apps/server/src/rooms/bus.ts) · [Room refresh](../apps/server/src/rooms/manager.ts)

Redis delivery can be interrupted. Active rooms check their board revision and current permissions every five seconds, so a missed revision notification can be recovered from PostgreSQL. A room with no connected clients is cleaned up after 30 seconds. When a replica restarts, it loads boards as clients join and rebuilds their document state from snapshots and the journal. View the two-replica scenario in the [integration test](../apps/server/tests/integration.test.ts).

## Assets, import, export, and version history

### Images

Uploading sends the selected PNG or JPEG as a multipart HTTP request. Elysia checks the upload shape, and the asset service checks the file size, file signature, image bounds, and current board edit role. Images have a 5 MiB per-file limit and a 100 MiB total limit per board. The API stores the bytes in `WhiteboardAsset` and gives the editor an `assetId` to put on an image element. Other clients need only receive the element and its ID through the document update. They fetch the bytes through an authenticated board asset route. Keeping bytes in the board’s database means they travel with the database backup. [Asset service](../apps/server/src/services/assets.ts) · [Image validation](../apps/server/src/services/image-format.ts) · [Upload and placement](../apps/web/features/editor/workspace.tsx)

### Templates and exports

Templates are ordinary board elements. `templateElements()` builds starter sticky notes and arrows from template definitions. Creating a board from a template runs this on the server. Inserting a template in the current editor uses the same shared function in the browser. [Template definitions](../packages/collaboration/templates.ts)

| Format | How the browser produces it |
| --- | --- |
| SVG | Converts the selected elements or whole board to paths, shapes, and text. Fetched images become embedded image data. |
| PNG | Draws the generated SVG onto a browser canvas and downloads the pixel image. |
| PDF | Embeds the raster render in a PDF with pdf-lib. |
| JSON | Saves the editable elements and any referenced image data in an ArynoDraw format with `version: 1`. |

The export dialog accepts a scope, scale, appearance, and transparent background where applicable. Import currently accepts ArynoDraw JSON. It validates the schema, rejects duplicate element IDs and missing image data, uploads embedded images to the destination board, and creates elements with fresh IDs. `copyElements()` remaps group IDs and arrow bindings to the copied shapes where possible. Importing places the content near the current view. [Export dialog](../apps/web/features/editor/dialogs.tsx) · [Export pipeline](../apps/web/features/editor/transfer.ts) · [Import](../apps/web/features/editor/workspace.tsx) · [Copy and ID remapping](../packages/collaboration/document.ts)

### Undo and version history solve different problems

Use **Undo** to reverse a recent local action in the current editor. Use a **checkpoint** to keep a saved state that authorized users can preview later. There are named checkpoints and automatic checkpoints. A named checkpoint captures the committed server document when the user requests it. A browser may still have local drafts, so check that its edits are saved before creating a checkpoint that should include them.

Previewing a checkpoint returns its historical drawing together with the **current** board revision. A restore supplies that revision when it requests the change. If an edit arrived after the preview opened, the API returns `409` and asks the user to reopen the preview. On a valid restore, it changes the live Yjs document in a transaction and adds an audit record linked to the source checkpoint. If an older element needs to be recreated, it receives a new ID and arrow bindings are remapped. This lets existing clients receive the restore through their normal update path. [Checkpoint and restore service](../apps/server/src/services/versions.ts) · [History dialog](../apps/web/features/editor/dialogs.tsx)

## HTTP and WebSocket reference

HTTP requests are suited to operations such as signing in, listing boards, and uploading a file. Each request asks the API for a specific action and gets a response. A WebSocket stays open to send frequent drawing updates and awareness in either direction.

### HTTP route groups

| Route | Operations and entry point |
| --- | --- |
| `/api/health` | `GET` tests access to the Whiteboard table and pings Redis. It returns `200` when these checks pass or `503` when a dependency is unavailable. |
| `/api/openapi` | The OpenAPI UI for inspecting the application’s documented routes. Better Auth’s catch-all route is hidden from this API description. |
| `/api/auth/*` and `/api/auth-options` | Better Auth handles account and session actions. The auth-options endpoint tells the form whether Google is configured and provides dummy credentials when local demo login is enabled. |
| `/api/users/me` | `GET` reads the signed-in account and preferences. `PATCH` updates the profile or preferences. |
| `/api/templates` | `GET` returns the available template definitions. |
| `/api/boards` and `/api/boards/:id` | Create, list, read, or update boards. The list supports `scope`, `q`, `sort`, `page`, and `limit`. `DELETE` moves a board to trash. |
| `/api/boards/:id/duplicate` and `/api/boards/:id/star` | Create a copy or set the current user’s star state. |
| `/api/boards/:id/members` | List collaborators or change and remove an individual membership. |
| `/api/boards/:id/invitations` and `/api/invitations/accept` | List, issue, revoke, or accept invitations. |
| `/api/boards/:id/versions` | List and create checkpoints, preview a version, or restore it with the expected revision. |
| `/api/boards/:id/assets` | Upload a board image or request a specific image by ID. |

In these paths, `:id` is a board UUID. The source registers the exact HTTP methods, parameters, and action-specific validation. ArynoDraw’s application errors carry an `error.message` field. Better Auth owns the responses under its own route. The API writes structured logs for requests and server errors. Log entries can be read as individual JSON objects. [HTTP route definitions](../apps/server/src/routes/api.ts) · [Error handling and request logs](../apps/server/src/app.ts)

### WebSocket messages and limits

The socket URL is `/ws/boards/:boardId`. The client derives the origin from the browser API configuration and switches `http` to `ws` or `https` to `wss`. The **upgrade** is the initial HTTP request that asks the server to open a WebSocket. Look for status `101` in browser developer tools when checking a successful upgrade. [Client connection](../apps/web/features/editor/provider.ts) · [Server upgrade route](../apps/server/src/websocket/routes.ts)

| Message | Purpose |
| --- | --- |
| Binary kind `0` | Yjs synchronization. Both sides send a state vector. The API returns missing and newly committed updates. |
| Binary kind `1` | Yjs awareness, such as cursor, selection, tool, movement preview, and presence identity supplied by the server. |
| Binary kind `2` | An editor submits a Yjs update and a sequence number. |
| Binary kind `3` | A larger submission arrives in numbered fragments. The server assembles and validates it as one update. |
| JSON `ready` and `permission` | Initial role and identity, or an access change while the board is open. |
| JSON `received`, `saved`, and `error` | Submission progress and failure details. A `saved` reply includes the committed board revision. |
| JSON `ping` and `pong` | Heartbeat messages used to find disconnected or inactive connections. |

Input checks bound documents to 5,000 stored elements and 8 MiB of encoded Yjs state. One update frame carries up to 512 KiB of update data, and a larger submission can use fragments. The API configures per-process request rate limits and socket backpressure. **Backpressure** means the server is sending data faster than a socket can deliver it. The room can close a slow socket so the browser can reconnect and fetch the missing changes. Limits are code settings and may be changed after testing. They are separate from measured performance. [Shared limits](../packages/validation/index.ts) · [Frame encoding](../packages/collaboration/protocol.ts) · [Socket limits and heartbeats](../apps/server/src/rooms/manager.ts) · [Server configuration](../apps/server/src/app.ts)

## Run the project

### Run the apps on your machine

Use this mode for normal code changes. Bun runs the web and API processes. Docker runs PostgreSQL and Redis. The base Compose publishes those two dependencies on loopback so host processes can connect.

1. Install Bun 1.5 and Docker Compose, then open a terminal at the repository root. On a fresh checkout, copy `.env.example` to `.env`. Use the development defaults for localhost unless you also change the origin and connection settings that depend on them.

   ```sh
   cp .env.example .env
   bun -e 'console.log(Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex"))'
   ```

2. Put the generated value in `BETTER_AUTH_SECRET`. The server expects at least 32 characters. Run the following commands from the repository root.

   ```sh
   bun install
   docker compose up -d --wait postgres redis
   bun run db:generate
   bun run db:migrate
   bun run dev
   ```

3. Visit `http://localhost:3000`. Create an account with a password of at least 10 characters. With the sample development settings, find the verification message in the API log and follow its link. Create a board from the dashboard and draw a shape.
4. Check readiness with `curl -fsS http://localhost:4000/api/health`. If it fails, check the API logs, the database and Redis containers, and whether migrations have been applied before investigating the canvas.

`db:generate` generates a Prisma client that knows the models and their TypeScript types. `db:migrate` applies the repository’s SQL migrations to the database named in the connection URL. A running PostgreSQL process can answer basic queries before the application tables exist, so both steps matter. [Setup summary](../README.md#local-development) · [Environment example](../.env.example) · [Database scripts](../package.json)

### Run the full Compose stack

With the local `.env` and auth secret in place, use `docker compose up -d --build --wait`. The Dockerfile installs dependencies and builds the API and web images. PostgreSQL and Redis start alongside a one-time migration container. Once migrations succeed and Redis is healthy, the API starts. Use `docker compose ps -a` to see the completed migration service and the ongoing services. The website is at `http://localhost:3000`, and `curl -fsS http://localhost:3000/api/health` checks the route used by the browser. Check port 4000 to isolate the backend when diagnosing a proxy failure. [Dockerfile](../Dockerfile) · [Base Compose](../docker-compose.yml)

At build time, local Compose sets `NEXT_PUBLIC_API_URL` to an empty string, so browsers load API and WebSocket URLs from the website origin. It also sets `API_PROXY_TARGET` to `http://server:4000`, the backend address that the Next.js container can reach. The API uses `WEB_ORIGIN` for callback URLs. This makes sign-in, session cookies, and board connections use the same public address. [Local rewrites](../apps/web/next.config.ts) · [Browser API client](../apps/web/lib/api.ts)

CI runs `bun run build` through Turborepo with `API_PROXY_TARGET` pointing to the test API. The Turbo build task includes this variable in its environment and cache key because Next.js bakes the rewrites into the build. Playwright checks the proxied `/api/health` before running browser tests in this mode. [Turbo build configuration](../turbo.json) · [Playwright startup configuration](../playwright.config.ts)

When the web and API are running on the host, use the `DATABASE_URL` and `REDIS_URL` from the sample environment. Containers use `COMPOSE_DATABASE_URL` and `COMPOSE_REDIS_URL`. Inside the Compose network, the database host is `postgres` and the cache host is `redis`. Inside any container, `localhost` refers to that same container. Keep the host and container connection settings aligned if you change the PostgreSQL password or port.

### Production routing and configuration

The production overlay runs Caddy as the public HTTPS entry point. Caddy forwards `/api/*` and `/ws/*` to the Elysia service and other requests to Next.js. The browser uses the site’s own origin. The overlay clears `API_PROXY_TARGET` because Caddy forwards API and WebSocket requests directly. Set `PUBLIC_HOST` to the deployable DNS name. The overlay sets the web and auth origins to the corresponding HTTPS URL and removes host port mappings for the internal services. [Production overlay](../docker-compose.prod.yml) · [Proxy routes](../Caddyfile)

| Configuration | What to check |
| --- | --- |
| `BETTER_AUTH_SECRET` | Use a private value and share it across API replicas in the same environment. |
| `BETTER_AUTH_URL` and `WEB_ORIGIN` | Match the public HTTPS origins. These affect invite and callback URLs, cookie behavior, and permitted browser requests. The production Compose overlay sets them from `PUBLIC_HOST`. |
| `NEXT_PUBLIC_API_URL` | A public build-time value. Use the API origin for a split local setup, or leave it empty for same-origin routing. Rebuild the web app when changing this value. |
| `API_PROXY_TARGET` | The Next.js proxy destination for a local same-origin build. Leave it empty when Caddy handles `/api` and `/ws`. |
| `RESEND_API_KEY` and `MAIL_FROM` | Production requires both. Configure the sender with the mail provider. |
| `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` | Both values enable the Google button. Register the callback at `<public-auth-origin>/api/auth/callback/google`. |
| `POSTGRES_PASSWORD` and `COMPOSE_DATABASE_URL` | Use a matching password in the database and the API or migration connection URI, with the Compose database hostname. |
| `COMPOSE_REDIS_URL` | Point the API instances at the same Redis service. |
| `TRUST_PROXY` | Use the supplied proxy configuration behind a private API ingress. Caddy supplies `X-Real-IP` for the API’s request limiter. |

The project’s launch command for the overlay is `docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build`. The PostgreSQL `pgdata` volume holds durable board and account data. Caddy also has volumes for its TLS and configuration data. Treat a deployment as verified after running migrations and testing login, socket connections, saved edits, and restart recovery against that deployment. The base Compose stack has been built and started locally, and both configuration files have passed validation. [Deployment instructions](../README.md#docker-deployment) · [Verification log](verification.md)

## Test and troubleshoot

### Which checks to run

| Check | Command and prerequisites | What it exercises |
| --- | --- | --- |
| Lint and types | `bun run lint` and `bun run typecheck` after installing dependencies and generating the Prisma client | Source rules and the web, API, and workspace type contracts |
| Unit tests | `bun run test` | Element and geometry logic, CRDT merge behavior, wire frame helpers, and image format detection |
| Integration | `RUN_INTEGRATION=1 bun run test` with migrated PostgreSQL, Redis, and a test auth secret | Separate API instances on ports 4401 and 4402, authenticated writes, visibility across replicas, changes in roles, offline replay, and document recovery after a server restart |
| Browser tests | Build the app, install the Playwright browsers, and run `bun run test:e2e` | Landing preview plus two signed-in sessions using Chromium and Firefox. Tests draw, move, resize, undo, replay an offline edit, compare JSON exports, and check that a downgraded viewer loses edit controls. |
| Load script | `bun run load` with a disposable board and local test credentials | Connections, sync round-trip timings, and optional durable-save timings |
| CI | Open a pull request or push an authorized branch | Installs dependencies, migrates test storage, runs checks and browsers, and builds Docker images |

Run service-backed tests against a development or test database. They create real test accounts and boards. Leave PostgreSQL and Redis running and stop any app processes on ports 3000 and 4000 before a local Playwright run so it starts the intended web build and API. Use this sequence after the local database setup.

```sh
export NEXT_PUBLIC_API_URL="" API_PROXY_TARGET=http://127.0.0.1:4000
bun run build
bun --bun playwright install chromium firefox
SCREENSHOTS=1 bun run test:e2e
```

The browser tests use the default host and port settings in `playwright.config.ts`. With screenshot capture enabled, the suite writes captures under `docs/screenshots/`. CI also publishes browser artifacts. CI and Docker use a frozen dependency install when `bun.lock` exists. The lockfile is still pending a successful networked install, and runtime verification is tracked in the verification log. [Browser configuration](../playwright.config.ts) · [Browser suite](../e2e/whiteboard.spec.ts) · [CI workflow](../.github/workflows/ci.yml) · [Verification log](verification.md)

The load script reads `LOAD_BOARD_ID` and `LOAD_SESSION_COOKIE`. Use a disposable board and keep the test cookie in your local shell. You can change the number of clients and rounds with `LOAD_CONNECTIONS` and `LOAD_ROUNDS`. `LOAD_WRITE=1` creates real elements and includes durable save measurements. The report contains counts, timing percentiles, and load-client resource usage. Record the database, Redis, and API setup alongside any measured result. [Load script](../scripts/load.ts)

### Browser failure artifacts

Open the GitHub Actions run summary and download `browser-artifacts`. The failed test directory under `test-results/` contains `error-context.md`, the failure screenshots, and `trace.zip`. Use `bun --bun playwright show-trace path/to/trace.zip` to inspect the actions, page state, and network requests. CI also prints the named collaboration steps in the job log. [Playwright trace viewer](https://playwright.dev/docs/trace-viewer)

### A manual collaboration check

1. Open an owner account in one browser profile and a different account in another profile. Using two tabs in the same profile can reuse a session cookie.
2. Create a board, enable invite links, generate an editor invite, and accept it from the second account.
3. Draw one shape from each editor. Wait for **All changes saved** in both windows and confirm both shapes appear in each window. Move one shape while the other editor changes a different element.
4. Disconnect the second browser with the board open, draw one more shape, and reconnect. Check that the shape appears in the owner’s window and the editing browser returns to **All changes saved**.
5. Change the second account’s role to viewer. Verify the editor switches to **View only**. Then remove that user from the board and verify its board view closes.
6. Open the board from a fresh session or restart the API in a test environment. Confirm the saved drawing can be loaded again. To test **offline reload**, use the built web app, open and cache a board online, then refresh that same browser profile while offline.

### Start from the symptom

| Symptom | What to inspect first |
| --- | --- |
| API readiness is `503` | Check `docker compose ps -a` and `docker compose logs migrate server postgres redis`. Verify the Whiteboard table exists and Redis is reachable from the API process’s network. |
| Sign-in says ArynoDraw could not be reached | Run `curl -fsS http://localhost:3000/api/health`. If it fails, check `http://localhost:4000/api/health` and `docker compose logs --tail=50 migrate server web`. Rebuild the full stack if you are still running a frontend built with the older direct API URL. |
| Registration succeeds and asks for verification | In local development, search the API logs for `development_email` and open the link in the corresponding browser. In production, check the mail delivery configuration. |
| Browser requests return `401` or enter a sign-in loop | Check the browser’s cookie, `NEXT_PUBLIC_API_URL`, `BETTER_AUTH_URL`, and `WEB_ORIGIN`. Use one hostname consistently for local testing. |
| A board request returns `404` | Check the board ID, selected account, current membership, and whether the board is in trash. Unknown boards and boards outside the account’s access use the same status. |
| The page loads but stays on **Connecting** | Check `/api/health`, then inspect `/ws/boards/...` in the browser’s Network panel. Confirm the upgrade, allowed origin, cookie, and proxy path. |
| Edits stay on **Received · saving** | The room got the submission. Check the API logs and PostgreSQL for slow or failing transactions. Confirm the volume has capacity and the active account can still edit. |
| Edits save in one browser but are late in another | Confirm the second socket is connected and authorized. In a multi-instance setup, check that the instances use the same database and Redis endpoint. Look for Redis publish or subscribe warnings and room refresh errors. |
| An offline reload says to open the board online first | Check that the same browser profile previously loaded the board, that the web app is a production build with the service worker registered, and that IndexedDB and Cache Storage are available. |
| Checkpoint restore returns `409` | Reopen the preview to load the current revision, then decide whether to restore. Other edits can change the revision between preview and confirmation. |
| A build cannot reproduce dependency resolution | Generate `bun.lock` with `bun install` in a networked environment. Check it into the repository so local builds, Docker, and CI can install from the same dependency resolution. |
| Docker’s Next.js build stops with `ENOENT` in `installDependencies` | Check the earlier output for a missing TypeScript dependency. The web workspace declares `@types/node` and the React types, and Docker installs them with Bun before the build starts. Refresh `bun.lock` if you have an older copy, then rebuild the web image. |

## Make and review a change

### Starting points for common work

| You want to change | Open these files together |
| --- | --- |
| Add a new kind of shape | Update `BoardElement`, the Zod schema, document defaults and allowed fields, drawing controls, rendering, and exports. Consider old boards and the JSON import format. [Types](../packages/types/index.ts) · [Validation](../packages/validation/index.ts) · [Document operations](../packages/collaboration/document.ts) · [Canvas](../apps/web/features/editor/canvas.tsx) · [Renderer](../apps/web/features/editor/render.tsx) · [Export](../apps/web/features/editor/transfer.ts) |
| Change a board permission | Update the common access decision and check both HTTP and socket paths. Exercise the change while a board is already open and when a user reconnects after editing offline. [Access helpers](../apps/server/src/middleware/access.ts) · [Sharing](../apps/server/src/services/sharing.ts) · [Room manager](../apps/server/src/rooms/manager.ts) |
| Add or change an API operation | Define its HTTP route and runtime validation, implement the read or write in the service, then update the browser client that calls it. Keep Eden’s inferred board routes in sync where used. [HTTP routes](../apps/server/src/routes/api.ts) · [Service directory](../apps/server/src/services) · [Client](../apps/web/lib/api.ts) |
| Change the database schema | Update the Prisma schema and create a named migration against a development database. Review the generated SQL, apply it to a test environment, regenerate the client, and verify existing data still loads. [Schema and migrations](../packages/database/prisma) |
| Change the save or reconnect logic | Trace both halves of the WebSocket and the PostgreSQL transaction. Check duplicate updates, acknowledgement loss, offline replay, and role changes. [Browser provider](../apps/web/features/editor/provider.ts) · [Wire helpers](../packages/collaboration/protocol.ts) · [Room manager](../apps/server/src/rooms/manager.ts) · [Persistence](../apps/server/src/collaboration/persistence.ts) |
| Change the design of a form or toolbar | Start with the feature and shared controls. Check keyboard access, light and dark themes, and selection or focus after a dialog closes. [Web features](../apps/web/features) · [Shared controls](../packages/ui/index.tsx) · [Styles](../apps/web/app/globals.css) |
| Change deployment or CI | Keep build-time browser settings separate from server secrets. Verify both Compose configurations, run the migrated stack, and record what the actual CI run covered. [Dockerfile](../Dockerfile) · [Compose](../docker-compose.yml) · [Production overlay](../docker-compose.prod.yml) · [CI](../.github/workflows/ci.yml) |

### Design decisions to preserve

- Write collaborative fields through the shared Yjs operations. Treat React’s visible element list as a view of the document.
- Apply the same access rules at request admission and when a write is committed. A socket that was allowed to open earlier can outlive an account’s edit permission.
- Keep the board update, revision and any snapshot write in the same transaction. Publish revision notifications after the transaction commits.
- Keep temporary presence off the durable board write path. Cursor traffic can be frequent and does not need to survive a restart.
- Keep state-vector synchronization and reconnect behavior compatible when changing the wire protocol. A new web build can share a deployment briefly with older browser tabs.
- Keep the existing board and export formats in mind when adding fields. Update both the TypeScript type and runtime schemas and test how older drawings are read.
- Document observed results with the command and environment that produced them. Config validation, a built image, a running stack, and a passed collaboration test verify different things.

The main trade-offs today are writes serialized per board, database-backed image storage, and a limit on encoded Yjs state that includes deleted structures. The repository provides a multi-replica integration test and a load script. Production latency and capacity still need measurement. Keep this guide current when a workflow or source location changes, the architecture reference current when contracts or trust boundaries change, and the verification log current when a check actually runs. [Architecture reference](architecture.md) · [Verification log](verification.md)
