FROM oven/bun:1.5.0 AS deps
WORKDIR /app
COPY . .
RUN if test -f bun.lock; then bun install --frozen-lockfile; else bun install; fi

FROM deps AS server-build
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build bun run db:generate
RUN bun run --filter @aryno/server build

FROM server-build AS server
WORKDIR /app
USER bun
EXPOSE 4000
CMD ["bun", "run", "--filter", "@aryno/server", "start"]

FROM deps AS web-build
ARG NEXT_PUBLIC_API_URL=""
ARG API_PROXY_TARGET=""
ENV NEXT_PUBLIC_API_URL=${NEXT_PUBLIC_API_URL}
ENV API_PROXY_TARGET=${API_PROXY_TARGET}
ENV NEXT_TELEMETRY_DISABLED=1
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build bun run db:generate
RUN CI=1 bun run --filter @aryno/web build

FROM web-build AS web
WORKDIR /app
RUN chown -R bun:bun /app/apps/web/.next
USER bun
EXPOSE 3000
CMD ["bun", "run", "--filter", "@aryno/web", "start"]
