# The write path: discovery, polling and migrations.
# Build from this directory: docker build collector

FROM --platform=$BUILDPLATFORM golang:1.25-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
ARG TARGETOS
ARG TARGETARCH
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /out/collector ./cmd/collector

FROM alpine:3.22
RUN apk add --no-cache ca-certificates tzdata && adduser -D -u 1000 collector
WORKDIR /app
ENV NODE_ENV=production \
    MIGRATIONS_DIR=/app/migrations \
    LOG_DIR=/app/logs \
    FALLBACK_DB_PATH=/app/data/fallback.db
COPY --from=build /out/collector /usr/local/bin/collector
COPY migrations migrations
RUN mkdir -p logs geoip data && chown collector:collector logs geoip data
USER collector
# Fails when no sample has reached the database for HEALTH_MAX_AGE_MS. The start
# period leaves room for migrations and the first sweep.
HEALTHCHECK --interval=60s --timeout=10s --start-period=5m --retries=3 \
    CMD ["collector", "healthcheck"]
ENTRYPOINT ["collector"]
