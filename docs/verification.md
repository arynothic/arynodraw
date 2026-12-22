# Verification log

## Initial implementation

| Phase | Checks in the workspace | Remaining verification |
| --- | --- | --- |
| Foundation | Bun 1.5.0 was present. The Prisma CLI validated the schema and generated a client with Bun. Its Node runtime generated the checked-in SQL from the schema when the Bun invocation produced no diff output. | Install the workspace dependencies, generate the client, apply the migration to PostgreSQL, and run authentication flows. |
| Board management | Bun transpiled account, dashboard, and editor entry points with external dependencies. | Exercise CRUD and permission workflows against the running API. |
| Canvas | Three Bun tests passed for world coordinates, cursor-centered zoom, and drag-selection bounds. | Run browser drawing, movement, resize, and input-device checks. |
| Collaboration | Bun bundled the server with external packages. The protocol has unit and replica test cases. | Execute Yjs and socket suites with dependencies installed. |
| Persistence and sharing | Schema validation, syntax checks, and two image validation tests passed. | Execute the database-backed tests for durability, invitations, viewer restrictions, and revocation. |
| Offline and scaling | Offline and replica test cases were added. | Launch Redis and two backend instances, then verify browser reconnection, IndexedDB replay, and cross-instance recovery. |
| Advanced editing | Bun transpiled the canvas, dialogs, export, and account entry points. | Test checkpoints, imports with images, all export formats, and asset policy in the browser. |
| Delivery | Both Compose variants passed `docker compose config --quiet`. | Build images, produce screenshots, run CI, and measure load. |

## Environment blockers

- `bun install` could not resolve the registry host. Several required packages, including Yjs, Elysia, Better Auth, and React Konva, were unavailable locally. A reproducible `bun.lock` could not be generated.
- The sandbox refused TCP listeners, including a Bun listener bound to loopback. The Docker daemon socket denied access. The required services could not be started for integrated verification.
- Headless Chromium exited on restricted socket operations. Browser captures and load measurements remain pending.
- Cached ESLint passed on the source tree. TypeScript checks for the shared types, validation, database, and UI packages passed using cached dependencies. At that stage the complete workspace TypeScript check, Next.js production build, and package-dependent tests were still pending.

## Compose recheck on 2026-12-22

Docker Compose 5.8.1 validated both configurations with `docker compose config --quiet` and `docker compose -f docker-compose.yml -f docker-compose.prod.yml config --quiet`. The production check used test values for required variables. The daemon socket returned permission denied in the sandbox, so that check covered configuration only.

## Next.js Docker build dependency check

Next.js 16.5.3 reported missing `@types/node` in a workspace fixture matching the original dependency declarations. That condition triggers its fallback install, which can fail with `ENOENT` in the Bun image. After declaring `@types/node` in the web workspace, the same Next.js TypeScript setup check passed with the cached packages. The Docker web build runs in CI mode so missing prerequisites surface directly. Docker daemon access and registry DNS still blocked a full rebuild and lockfile generation in this session.

The next Docker run compiled the web app and reported six TypeScript errors in board and version persistence. Reproduced all six with the generated Prisma 6.19.3 client and the reported Yjs return type. Copying the encoded bytes into an `ArrayBuffer`-backed `Uint8Array` cleared all six errors in the targeted check. The affected API source also bundled successfully with dependencies marked external.

## Local Compose startup

The developer’s `docker compose up -d --build` output showed the web, API, and migration images built. PostgreSQL and Redis reported healthy, the one-shot migration container exited, and both app containers reported running. `GET /api/health` returned `{"status":"ok"}`, confirming the local API could query the `Whiteboard` table and ping Redis. The separate sandbox still could not reach the Docker daemon or host API. Browser registration, board creation, and collaboration still need a recorded smoke test.

## Frontend polish and local demo account

Tailwind compiled the new shared component styles. Cached ESLint, Bun transpilation, and the five geometry and image tests passed. Seven isolated Bun checks covered the demo account configuration, including loopback development, disabled demo login, required verification, configured mail delivery, remote origins, and production. The checks used stubbed auth dependencies. The sandbox’s registry and Docker restrictions still prevent verifying the updated build and demo sign-in in a real browser here.

## Charcoal and blue interface

Tailwind compiled the updated palette and controls. ESLint, Bun transpilation, Compose configuration validation, and five geometry and image tests passed. The main text, muted text, and primary button color pairs checked at 4.5:1 or higher in both palettes.

Firefox rendered the landing markup with the compiled styles in a static review fixture. The dark desktop, light desktop, and 320 px mobile layouts were inspected. The mobile check confirmed that the sign-up and preview controls fit after a header spacing adjustment. The fixture used cached React dependencies and skipped animation and hydration. The Playwright case for narrow screens and theme persistence still needs a running app. [Browser test](../e2e/whiteboard.spec.ts)

## Local sign-in routing

Resolved Compose configuration confirmed that local builds route requests through Next.js with matching web and auth origins, and the production overlay uses Caddy. The cached Next.js route loader confirmed that sign-in, auth options, board API paths, and board WebSocket paths resolve to the internal API, while page and static paths stay with Next.js. ESLint, Bun transpilation, and five existing tests passed. The sandbox denied access to the Docker daemon and refused a local TCP listener, so the sign-in and network-error Playwright cases still need to run against a started stack. [Playwright suite](../e2e/whiteboard.spec.ts)

## CI browser failures on `902b6c5`

GitHub Actions reported one passing Playwright test and four failures. The mobile assertion showed that Chromium clipped the sign-up link at 320 px. The header now constrains the wordmark column and reserves the space the actions need. A static Firefox fixture measured both sign-up controls inside the 320 px viewport, even after increasing the wordmark size. The Chromium assertion still needs a CI rerun. [Mobile styles](../apps/web/app/globals.css)

A before-and-after Turbo fixture calling the actual Next.js configuration reproduced the empty rewrite list with the committed build configuration. After including `API_PROXY_TARGET` in the build task environment, Next.js generated both the API and WebSocket rewrites. Playwright now checks API health through the same proxy used by the browser. The sign-in error assertion is scoped to the account page so it ignores the app router’s separate accessibility announcement. [Turbo configuration](../turbo.json) · [Playwright startup](../playwright.config.ts) · [Browser suite](../e2e/whiteboard.spec.ts)

## Collaboration browser failure on `cfe4450`

The CI rerun passed the public preview, mobile layout, password sign-in, and sign-in error tests. The collaboration test reached the Share dialog on its first attempt. Playwright’s `check()` call expected the checkbox to change immediately, but the UI waits for the API to save the sharing setting. The test now clicks and waits for the saved checkbox state. On the CI retry, registration stayed on `/register` and the output showed only the URL timeout. The helper now checks the HTTP response and retries once if the service returns `429` with a numeric retry delay. The full collaboration flow still needs a CI rerun. [Browser suite](../e2e/whiteboard.spec.ts)

An isolated Bun fixture exercised the updated helpers with stand-ins for the browser and server. It covered a delayed sharing update, a registration response that asks for a retry, and a registration error that needs to fail immediately. ESLint and Bun transpilation also passed.

## Redis cleanup on `1fa4420`

The CI log showed an exception from Bun’s Redis `unsubscribe` during server teardown. A direct Bun 1.5.0 check reproduced the synchronous throw when no subscription was active. The updated lifecycle waits for a pending subscription and unsubscribes only after it succeeds. Six local Bun tests passed, including the native cleanup regression. Four isolated tests with a Redis stand-in covered concurrent startup, shutdown during connect and subscribe, and retry after a failed connection. ESLint and the server bundle passed. Local sandbox restrictions prevented a live Redis restart test. CI integration now asserts that every test API process exits successfully. [Room bus test](../apps/server/tests/room-bus.test.ts) · [Integration suite](../apps/server/tests/integration.test.ts)

The same run reported a 60-second timeout in both attempts of the collaboration browser test. No blocked action was shown in the supplied log. CI now prints the collaboration steps and applies a shorter timeout to browser actions and download events so a rerun can identify the stalled action. Checkout and artifact upload also moved to their Node.js 24 action versions to address the runner warning. [Browser suite](../e2e/whiteboard.spec.ts) · [Playwright configuration](../playwright.config.ts) · [CI workflow](../.github/workflows/ci.yml)

## Invitation navigation failure on `f294578`

The browser trace showed a successful invitation API response followed by Firefox navigation to `on`. The test’s partial label selector found the “Allow invitation links” checkbox before the generated link field appeared, so it returned the default checkbox value. The test now waits for the textbox with the exact accessible name “Invitation link,” then uses its value to navigate. [Browser suite](../e2e/whiteboard.spec.ts)

## Layered canvas interaction on `00c63a8`

The CI rerun passed the four standalone browser tests. The collaboration test also completed board creation, invitation acceptance in Firefox, and drawing and saving in both browsers. Its next click targeted the first DOM canvas, which sits beneath another Konva canvas. The test now clicks the shared canvas container and repeats the select-all shortcut while it waits for the expected count. This lets it observe a peer update that arrives after the local save acknowledgment. The full browser run still needs CI verification. [Browser suite](../e2e/whiteboard.spec.ts) · [Canvas layers](../apps/web/features/editor/canvas.tsx)

A Firefox fixture confirmed that the pointer hit the upper canvas and that canvas was inside the shared container. An isolated Bun fixture verified that the helper selects again when a peer shape arrives after its first attempt. ESLint, targeted TypeScript checks, and six local Bun tests passed.

Record the command, outcome, and relevant environment or dependency versions for each check when it runs.
