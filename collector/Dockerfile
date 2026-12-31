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
    LOG_DIR=/app/logs
COPY --from=build /out/collector /usr/local/bin/collector
COPY migrations migrations
RUN mkdir -p logs geoip && chown collector:collector logs geoip
USER collector
ENTRYPOINT ["collector"]
