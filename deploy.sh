#!/usr/bin/env bash
# WhatUWish 生产部署脚本（服务器端执行，镜像由 GitHub Actions 构建并推送 GHCR）。
#
# 设计约定：
# - 服务器只拉取 IMAGE_TAG 对应的 GHCR 镜像，不在生产机 docker compose build。
# - 部署前可传入 DEPLOY_BUNDLE（仓库对应 commit 的部署包目录）同步 compose、docs/dev-ops 与 docs/sql：
#   覆盖前备份旧文件，.env 只留在服务器且永不被覆盖，同步或 compose 校验失败立即中止。
# - 切换前对比 env.example 与服务器 .env 的变量名（只比名字、不输出值）；缺失则中止并列出缺失变量名。
# - 记录当前运行容器镜像标签作为回滚点；健康检查失败自动切回旧标签并非零退出。
# - 当前项目没有自动数据库迁移工具（无 Flyway/Liquibase、无 ddl-auto）：
#   第 3 步显式打印人工迁移提示；设置 MIGRATION_REQUIRED=true 时会在切换流量前中止。
# - 部署完成后清理悬空镜像，每个 GHCR 组件保留最近 KEEP_IMAGE_VERSIONS 个版本标签。
#
# 用法（服务器部署目录，例如 /opt/whatuwish/app）：
#   IMAGE_TAG=<commit-sha> ./deploy.sh
#   IMAGE_TAG=<commit-sha> DEPLOY_BUNDLE=/tmp/incoming ./deploy.sh
# 可选环境变量：
#   DEPLOY_DIR（默认脚本所在目录）、COMPOSE_FILE（默认 docker-compose.prod.yml）、
#   ENV_FILE（默认 .env）、HEALTHCHECK_URL（默认 https://127.0.0.1/api/v1/health）、
#   HEALTHCHECK_TIMEOUT_SECONDS（默认 120）、ROLLBACK_ON_FAILURE（默认 true）、
#   MIGRATION_REQUIRED（默认 false）、DB_MIGRATION_HOOK（可选迁移脚本路径）、
#   KEEP_IMAGE_VERSIONS（默认 2）。

set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY_DIR="${DEPLOY_DIR:-$SCRIPT_DIR}"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"
ENV_FILE="${ENV_FILE:-.env}"
DEPLOY_BUNDLE="${DEPLOY_BUNDLE:-}"

IMAGE_TAG="${IMAGE_TAG:-}"
APP_CONTAINER="${APP_CONTAINER:-whatuwish-app}"
HEALTHCHECK_URL="${HEALTHCHECK_URL:-https://127.0.0.1/api/v1/health}"
HEALTHCHECK_TIMEOUT_SECONDS="${HEALTHCHECK_TIMEOUT_SECONDS:-120}"
HEALTHCHECK_INTERVAL_SECONDS="${HEALTHCHECK_INTERVAL_SECONDS:-3}"
ROLLBACK_HEALTHCHECK_TIMEOUT_SECONDS="${ROLLBACK_HEALTHCHECK_TIMEOUT_SECONDS:-120}"
ROLLBACK_ON_FAILURE="${ROLLBACK_ON_FAILURE:-true}"
MIGRATION_REQUIRED="${MIGRATION_REQUIRED:-false}"
DB_MIGRATION_HOOK="${DB_MIGRATION_HOOK:-}"
KEEP_IMAGE_VERSIONS="${KEEP_IMAGE_VERSIONS:-2}"
GHCR_PREFIX="${GHCR_PREFIX:-ghcr.io/flocier886/whatuwish}"

resolve_path() {
  local path="$1"
  if [[ "$path" = /* ]]; then
    printf '%s\n' "$path"
  else
    printf '%s\n' "$DEPLOY_DIR/$path"
  fi
}

COMPOSE_PATH="$(resolve_path "$COMPOSE_FILE")"
ENV_PATH="$(resolve_path "$ENV_FILE")"
OLD_TAG=""
OLD_IMAGE=""
OLD_PY_IMAGE=""
OLD_NGINX_IMAGE=""

log() {
  printf '[deploy] %s\n' "$*"
}

die() {
  printf '[deploy] ERROR: %s\n' "$*" >&2
  exit 1
}

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || die "缺少命令：$1"
}

file_digest() {
  sha256sum "$1" | awk '{print $1}'
}

env_file_keys() {
  # 只提取变量名；忽略注释、空行和 CR。不输出任何值。
  tr -d '\r' < "$1" | grep -E '^[[:space:]]*[A-Za-z_][A-Za-z0-9_]*=' | sed -E 's/^[[:space:]]*([A-Za-z_][A-Za-z0-9_]*)=.*/\1/' | sort -u
}

check_env_keys() {
  local example_file="$1"
  [[ -f "$example_file" ]] || die "缺少 env.example 变量清单：$example_file（env.example 是变量清单唯一来源，未切换流量）"
  local missing
  missing="$(comm -23 <(env_file_keys "$example_file") <(env_file_keys "$ENV_PATH"))"
  if [[ -n "$missing" ]]; then
    log "服务器 .env 缺少以下变量（只列变量名，不输出值）："
    while IFS= read -r key; do
      [[ -n "$key" ]] && log "  - $key"
    done <<< "$missing"
    local missing_count
    missing_count="$(printf '%s\n' "$missing" | grep -c . || true)"
    die "服务器 .env 缺少 ${missing_count} 个变量（对照 env.example）；请先在服务器 .env 补齐这些变量后再重新部署（未切换流量）。"
  fi
  log "服务器 .env 变量名检查通过：env.example 中所有变量名均已存在。"
}

compose_with_tag() {
  local tag="$1"
  shift
  (cd "$DEPLOY_DIR" && IMAGE_TAG="$tag" docker compose \
    --project-directory "$DEPLOY_DIR" \
    --env-file "$ENV_PATH" \
    -f "$COMPOSE_PATH" "$@")
}

compose() {
  compose_with_tag "$IMAGE_TAG" "$@"
}

detect_current_tag() {
  local image=""
  image="$(docker inspect --format '{{.Config.Image}}' "$APP_CONTAINER" 2>/dev/null || true)"
  if [[ -z "$image" ]]; then
    OLD_IMAGE=""
    OLD_TAG=""
    OLD_PY_IMAGE=""
    OLD_NGINX_IMAGE=""
    return 0
  fi
  OLD_IMAGE="$image"
  # 在任何切换之前记录三个自有容器的旧镜像引用；compose up 之后容器已换成新镜像，
  # 回滚时必须用这里记录的旧引用，不能事后重新 inspect 容器。
  OLD_PY_IMAGE="$(docker inspect --format '{{.Config.Image}}' whatuwish-python 2>/dev/null || true)"
  OLD_NGINX_IMAGE="$(docker inspect --format '{{.Config.Image}}' whatuwish-nginx 2>/dev/null || true)"
  local tag=""
  if [[ "$image" != *@* ]]; then
    if [[ "$image" == *:* ]]; then
      tag="${image##*:}"
    else
      tag="latest"
    fi
  fi
  if [[ "$tag" =~ ^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$ ]]; then
    OLD_TAG="$tag"
  else
    # digest 或无 tag 的旧镜像（旧 --build 流程）无法直接作为 IMAGE_TAG 回滚，
    # 生成一个合法回滚标签，稍后把旧镜像 retag 到 GHCR 仓库名再回滚。
    OLD_TAG="rollback-$(date +%Y%m%d-%H%M%S)"
  fi
}

prepare_rollback_images() {
  # 旧流程（docker compose build）镜像名是 whatuwish-app:local 等，而新 compose 固定引用
  # ghcr.io/.../<component>:$IMAGE_TAG。回滚前把旧容器当前镜像 retag 到 GHCR 仓库名，
  # 使 `IMAGE_TAG=$OLD_TAG compose up` 能直接使用本机旧镜像（不依赖 registry 里是否有该 tag）。
  local pair component image target
  for pair in "app:$OLD_IMAGE" "python:$OLD_PY_IMAGE" "frontend:$OLD_NGINX_IMAGE"; do
    component="${pair%%:*}"
    image="${pair#*:}"
    if [[ -z "$image" ]]; then
      log "WARN：未记录到旧组件 $component 的镜像，回滚时该组件不会切回旧镜像。"
      continue
    fi
    target="$GHCR_PREFIX-$component:$OLD_TAG"
    if [[ "$image" != "$target" ]]; then
      if docker tag "$image" "$target" >/dev/null 2>&1; then
        log "回滚准备：已把旧镜像 $image 标记为 $target"
      else
        log "WARN：旧镜像 $image retag 为 $target 失败。"
      fi
    fi
  done
}

list_ghcr_images() {
  # 从当前同步后的 compose 计算所有自有 GHCR 镜像（含未来新增的自建服务），用于部署前拉取。
  compose config --images 2>/dev/null | grep -E "^${GHCR_PREFIX}-" | sort -u || true
}

restore_backup() {
  local backup_dir="$1"
  local rel
  for rel in docker-compose.prod.yml deploy.sh docs/dev-ops docs/sql; do
    rm -rf "$DEPLOY_DIR/$rel"
    if [[ -e "$backup_dir/$rel" ]]; then
      mkdir -p "$DEPLOY_DIR/$(dirname "$rel")"
      cp -a "$backup_dir/$rel" "$DEPLOY_DIR/$rel"
    fi
  done
  if [[ -f "$DEPLOY_DIR/deploy.sh" ]]; then
    chmod +x "$DEPLOY_DIR/deploy.sh"
  fi
}

sync_bundle() {
  local bundle="$DEPLOY_BUNDLE"
  if [[ -z "$bundle" ]]; then
    # 手工直接执行脚本时，用服务器当前 deploy 目录里的 env.example 作为变量清单检查。
    check_env_keys "$DEPLOY_DIR/docs/dev-ops/prod/env.example"
    return 0
  fi
  [[ -d "$bundle" ]] || die "DEPLOY_BUNDLE 不存在或不是目录：$bundle"

  local rel
  for rel in docker-compose.prod.yml deploy.sh \
      docs/dev-ops/prod/nginx.conf \
      docs/dev-ops/prod/env.example \
      docs/dev-ops/mysql/sql/whatuwish-schema.sql; do
    [[ -e "$bundle/$rel" ]] || die "部署包缺少必需文件 $rel，停止同步（未切换流量）"
  done
  [[ -d "$bundle/docs/sql" ]] || die "部署包缺少目录 docs/sql，停止同步（未切换流量）"

  # 在任何文件覆盖前检查变量名；缺失时服务器目录保持原样，列出缺失变量名后中止。
  check_env_keys "$bundle/docs/dev-ops/prod/env.example"

  local env_digest_before
  env_digest_before="$(file_digest "$ENV_PATH")"

  local stamp backup_dir
  stamp="$(date +%Y%m%d-%H%M%S)"
  backup_dir="$DEPLOY_DIR/.deploy-backups/$stamp"
  mkdir -p "$backup_dir"
  for rel in docker-compose.prod.yml deploy.sh docs/dev-ops docs/sql; do
    if [[ -e "$DEPLOY_DIR/$rel" ]]; then
      mkdir -p "$backup_dir/$(dirname "$rel")"
      cp -a "$DEPLOY_DIR/$rel" "$backup_dir/$rel"
    fi
  done
  log "旧 compose/deploy/docs 已备份到：$backup_dir"

  cp -a "$bundle/docker-compose.prod.yml" "$DEPLOY_DIR/docker-compose.prod.yml"
  cp -a "$bundle/deploy.sh" "$DEPLOY_DIR/deploy.sh"
  chmod +x "$DEPLOY_DIR/deploy.sh"

  mkdir -p "$DEPLOY_DIR/docs"
  rm -rf "$DEPLOY_DIR/docs/dev-ops.incoming"
  cp -a "$bundle/docs/dev-ops" "$DEPLOY_DIR/docs/dev-ops.incoming"
  rm -rf "$DEPLOY_DIR/docs/dev-ops"
  mv "$DEPLOY_DIR/docs/dev-ops.incoming" "$DEPLOY_DIR/docs/dev-ops"

  mkdir -p "$DEPLOY_DIR/docs"
  rm -rf "$DEPLOY_DIR/docs/sql"
  cp -a "$bundle/docs/sql" "$DEPLOY_DIR/docs/sql"

  if [[ "$(file_digest "$ENV_PATH")" != "$env_digest_before" ]]; then
    restore_backup "$backup_dir"
    die ".env 在同步过程中发生变化，已恢复部署文件并中止（.env 必须只留在服务器）"
  fi

  # 用新 compose + 服务器 .env 做静态校验；失败时恢复旧文件，明确中止。
  if ! compose config -q; then
    restore_backup "$backup_dir"
    die "compose 同步后配置校验失败，已恢复旧版部署文件并中止（未切换流量）"
  fi
  log "compose、docs/dev-ops 与 docs/sql 已同步；.env 保持服务器原文件未被覆盖。"
}

run_migration_step() {
  log "==> [3/7] 数据库结构迁移检查"
  cat <<'EOF'
[MIGRATION PLACEHOLDER] 当前项目未接入自动数据库迁移工具：
  - Java 侧没有 Flyway/Liquibase，也没有启用 Hibernate ddl-auto 自动改表；
  - MySQL 新库结构由 docs/dev-ops/mysql/sql/whatuwish-schema.sql 初始化；
  - 已有库增量变更靠 docs/sql/*.sql 人工按变更执行（无迁移版本表，不会自动回放）。
本次部署不会自动执行任何 DDL，也不会把“未迁移”报告成已迁移。
如果本 commit 包含新表/改表：
  1. 先在服务器上按变更执行对应 docs/sql/<change>.sql（已随部署包同步到部署目录），并确认执行成功；
  2. 核对 SHOW TABLES / DESCRIBE / 迁移脚本输出；
  3. 确认后再重新部署；不要在未完成迁移时切新版本流量。
如需在部署中接入自动迁移，请设置 DB_MIGRATION_HOOK 指向服务器上的迁移脚本；脚本失败会在此中止。
EOF
  if [[ -n "$DB_MIGRATION_HOOK" ]]; then
    if [[ -x "$DB_MIGRATION_HOOK" ]]; then
      if ! "$DB_MIGRATION_HOOK"; then
        die "数据库迁移失败（DB_MIGRATION_HOOK），已中止在切换流量前。"
      fi
    elif [[ -f "$DB_MIGRATION_HOOK" ]]; then
      if ! bash "$DB_MIGRATION_HOOK"; then
        die "数据库迁移失败（DB_MIGRATION_HOOK），已中止在切换流量前。"
      fi
    else
      die "DB_MIGRATION_HOOK 不存在或不可执行：$DB_MIGRATION_HOOK（未切换流量）"
    fi
    log "数据库迁移钩子执行成功。"
    return 0
  fi
  if [[ "$MIGRATION_REQUIRED" == "true" ]]; then
    die "MIGRATION_REQUIRED=true：请先按上面提示人工完成数据库迁移，再把该输入设为 false 重新部署（当前未切换流量）。"
  fi
  log "迁移占位检查完成：未执行自动 DDL；如本提交含结构变更，必须由操作者先完成手工迁移。"
}

wait_health() {
  local timeout_seconds="$1"
  local deadline=$((SECONDS + timeout_seconds))
  local response=""
  while (( SECONDS < deadline )); do
    response="$(curl -kfsS --connect-timeout 2 --max-time 5 "$HEALTHCHECK_URL" 2>/dev/null || true)"
    if printf '%s' "$response" | grep -qE '"status"[[:space:]]*:[[:space:]]*"UP"'; then
      return 0
    fi
    sleep "$HEALTHCHECK_INTERVAL_SECONDS"
  done
  return 1
}

rollback_or_die() {
  local reason="$1"
  printf '[deploy] ERROR: %s\n' "$reason" >&2
  if [[ "$ROLLBACK_ON_FAILURE" != "true" ]]; then
    die "部署失败且 ROLLBACK_ON_FAILURE=$ROLLBACK_ON_FAILURE，未执行自动回滚。"
  fi
  if [[ -z "$OLD_TAG" || "$OLD_TAG" == "$IMAGE_TAG" ]]; then
    die "部署失败，但没有可用的旧标签回滚点（首次部署或新旧标签相同），请人工检查（未自动切回）。"
  fi
  log "尝试回滚到旧标签：$OLD_TAG（旧镜像：$OLD_IMAGE）"
  prepare_rollback_images
  if ! compose_with_tag "$OLD_TAG" up -d --no-build; then
    die "回滚启动失败，请人工介入（旧标签 $OLD_TAG）。"
  fi
  if wait_health "$ROLLBACK_HEALTHCHECK_TIMEOUT_SECONDS"; then
    log "已回滚到旧标签 $OLD_TAG，旧版本健康检查通过。"
  else
    log "已切回旧标签 $OLD_TAG，但旧版本健康检查仍失败，请立即人工检查。"
  fi
  exit 1
}

cleanup_old_images() {
  log "==> [7/7] 清理悬空镜像（每个组件保留最近 ${KEEP_IMAGE_VERSIONS} 个版本标签）"
  docker image prune -f >/dev/null 2>&1 || true
  local repo
  local repos=()
  mapfile -t repos < <(list_ghcr_images | sed -E 's/:[^:/]+$//' | sort -u)
  for repo in "${repos[@]}"; do
    local tags=()
    mapfile -t tags < <(
      docker image ls --format '{{.CreatedAt}}\t{{.Repository}}:{{.Tag}}' "$repo" 2>/dev/null \
        | sort -r \
        | cut -f2- \
        | grep -Ev ':(latest|<none>)$' \
        || true
    )
    if (( ${#tags[@]} > KEEP_IMAGE_VERSIONS )); then
      local old
      for old in "${tags[@]:$KEEP_IMAGE_VERSIONS}"; do
        docker image rm "$old" >/dev/null 2>&1 || true
      done
    fi
  done
}

main() {
  log "==> [1/7] 部署前检查与回滚点"
  [[ -n "$IMAGE_TAG" ]] || die "必须设置 IMAGE_TAG（例如 IMAGE_TAG=<commit-sha> ./deploy.sh）"
  if ! printf '%s' "$IMAGE_TAG" | grep -qE '^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$'; then
    die "IMAGE_TAG 格式非法：$IMAGE_TAG"
  fi
  [[ -d "$DEPLOY_DIR" ]] || die "DEPLOY_DIR 不存在：$DEPLOY_DIR"
  [[ -f "$ENV_PATH" ]] || die "未找到服务器 .env：$ENV_PATH（.env 只在服务器保存，不随仓库同步）"
  require_cmd docker
  require_cmd curl
  require_cmd comm
  docker compose version >/dev/null 2>&1 || die "docker compose 不可用"
  detect_current_tag
  if [[ -n "$OLD_TAG" ]]; then
    log "当前运行标签（回滚点）：$OLD_TAG（$OLD_IMAGE）"
  else
    log "当前没有运行中的 $APP_CONTAINER 容器，本次部署没有旧标签回滚点。"
  fi

  log "==> [2/7] 同步 compose / 部署文件"
  sync_bundle
  [[ -f "$COMPOSE_PATH" ]] || die "未找到 compose 文件：$COMPOSE_PATH"

  run_migration_step

  log "==> [4/7] 拉取新镜像：IMAGE_TAG=$IMAGE_TAG"
  local images=()
  mapfile -t images < <(list_ghcr_images)
  if (( ${#images[@]} == 0 )); then
    die "未从 compose 解析到任何 ${GHCR_PREFIX}-* 镜像（未切换流量）。"
  fi
  local image
  for image in "${images[@]}"; do
    log "拉取：$image"
    if ! docker pull "$image"; then
      die "拉取镜像失败：$image（未切换流量）；请检查服务器 GHCR 登录（docker login ghcr.io，read:packages）/网络与镜像标签是否存在。"
    fi
  done

  log "==> [5/7] 切换新镜像"
  if ! compose up -d --no-build; then
    rollback_or_die "docker compose up -d 失败"
  fi

  log "==> [6/7] 健康检查：$HEALTHCHECK_URL（最长 ${HEALTHCHECK_TIMEOUT_SECONDS}s）"
  if ! wait_health "$HEALTHCHECK_TIMEOUT_SECONDS"; then
    rollback_or_die "健康检查失败或超时"
  fi

  cleanup_old_images

  log "部署完成：IMAGE_TAG=$IMAGE_TAG（commit SHA），健康检查通过，回滚点=${OLD_TAG:-无}，结果=PASS"
}

main "$@"
