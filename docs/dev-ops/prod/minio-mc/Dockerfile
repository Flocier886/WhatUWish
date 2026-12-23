# 与 minio 服务同理：minio/mc 社区镜像已下架，从官方二进制构建同 tag 镜像。
# 当前按 linux/amd64 构建；如服务器为 arm64，将 URL 中的 linux-amd64 改为 linux-arm64。
FROM alpine:3.20
ARG MC_URL=https://dl.min.io/client/mc/release/linux-amd64/archive/mc.RELEASE.2025-04-16T18-13-26Z
ARG MC_FALLBACK_URL=https://dl.minio.org.cn/client/mc/release/linux-amd64/archive/mc.RELEASE.2025-04-16T18-13-26Z
RUN apk add --no-cache ca-certificates curl \
 && (curl -fL --retry 5 -o /usr/local/bin/mc "$MC_URL" \
     || curl -fL --retry 5 -o /usr/local/bin/mc "$MC_FALLBACK_URL") \
 && chmod +x /usr/local/bin/mc
ENTRYPOINT ["mc"]
