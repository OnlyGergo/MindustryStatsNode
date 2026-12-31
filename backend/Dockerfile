# The web app: the backend API plus the SSR frontend it serves in-process.
# Build from the repository root: docker build -f backend/Dockerfile .

# Everything before the final stage runs on the build machine's own
# architecture, so multi-arch builds don't compile under emulation.
FROM --platform=$BUILDPLATFORM oven/bun:1.4.5-slim AS manifests
WORKDIR /app
COPY package.json bun.lock bunfig.toml ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/
COPY common/package.json common/

FROM manifests AS build
RUN bun install --frozen-lockfile
COPY backend backend
COPY frontend frontend
COPY common common
COPY scripts scripts
ARG VERSION=dev
ARG COMMIT=unknown
RUN bun run build && bun run typecheck

FROM manifests AS prod-deps
ARG TARGETARCH
# Bun names amd64 "x64"; this picks the right optional native packages.
RUN bun install --production --frozen-lockfile --os=linux \
    --cpu="$([ "$TARGETARCH" = amd64 ] && echo x64 || echo "$TARGETARCH")"

FROM oven/bun:1.4.5-slim
WORKDIR /app
ENV NODE_ENV=production \
    LOG_DIR=/app/logs \
    UPLOAD_DIR=/app/uploads
COPY --from=prod-deps /app ./
COPY --from=build /app/backend/src backend/src
COPY --from=build /app/common common
COPY --from=build /app/frontend/dist frontend/dist
RUN mkdir -p logs uploads && chown bun:bun logs uploads
USER bun
EXPOSE 3000
# The slim image has no curl.
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
    CMD ["bun", "-e", "const r = await fetch(`http://127.0.0.1:${process.env.PORT || 3000}/api/health`); process.exit(r.ok ? 0 : 1)"]
CMD ["bun", "backend/src/index.ts"]
