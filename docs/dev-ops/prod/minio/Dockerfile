# MinIO 官方在 2025 年删除了社区 Docker 镜像（minio/minio、quay.io/minio/minio），
# 改为从官方二进制构建同 tag 镜像，避免 compose 依赖已下架的远程镜像。
# 当前按 linux/amd64 构建；如服务器为 arm64，将 URL 中的 linux-amd64 改为 linux-arm64。
FROM alpine:3.20
ARG MINIO_URL=https://dl.min.io/server/minio/release/linux-amd64/archive/minio.RELEASE.2025-04-22T22-12-26Z
ARG MINIO_FALLBACK_URL=https://dl.minio.org.cn/server/minio/release/linux-amd64/archive/minio.RELEASE.2025-04-22T22-12-26Z
RUN apk add --no-cache ca-certificates curl \
 && (curl -fL --retry 5 -o /usr/local/bin/minio "$MINIO_URL" \
     || curl -fL --retry 5 -o /usr/local/bin/minio "$MINIO_FALLBACK_URL") \
 && chmod +x /usr/local/bin/minio
ENTRYPOINT ["minio"]
