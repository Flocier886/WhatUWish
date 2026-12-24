#!/usr/bin/env python3
"""生产部署前检查：只输出键名/原因，不回显任何密钥值。

用法（在仓库根目录执行）：
    python3 tools/check-prod-deploy.py
    python3 tools/check-prod-deploy.py --env-file .env
    python3 tools/check-prod-deploy.py --skip-host-files   # 本地只检查 .env 与仓库文件时使用

检查内容：
- .env 是否存在且已保存（占位符未替换会被判 FAIL）；
- 必需密钥/开关是否齐全、是否满足 Java 生产启动守卫；
- RabbitMQ 是否仍使用跨容器不可登录的 guest；
- S3/MinIO、MySQL/PGVector 库名、CORS、注册开关等一致性；
- 服务器上的 application-prod.yml / application.local.yaml / 证书 / 搜索 Provider 是否就位。
"""

from __future__ import annotations

import os
import re
import sys
from pathlib import Path

KEY_LINE = re.compile(r"^([A-Z0-9_]+)=(.*)$")
PLACEHOLDER_MARKERS = (
    "change-me",
    "replace-with",
    "your-",
    "填写",
    "todo",
    "example",
)


def read_env(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        match = KEY_LINE.match(line.strip())
        if not match:
            continue
        key, value = match.group(1), match.group(2).strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
            value = value[1:-1]
        values.setdefault(key, value)
    return values


def is_placeholder(value: str) -> bool:
    lowered = value.strip().lower()
    if not lowered:
        return True
    if lowered.startswith("<") and lowered.endswith(">"):
        return True
    return any(marker in lowered for marker in PLACEHOLDER_MARKERS)


def truthy(value: str | None) -> bool:
    return (value or "").strip().lower() in {"1", "true", "yes", "on"}


def database_from_jdbc(url: str, prefix: str) -> str:
    match = re.match(re.escape(prefix) + r"[^/]+/([^?]+)", url.strip())
    return match.group(1) if match else ""


def check_local_search_config(path: Path) -> tuple[int, int, bool]:
    """返回 (未注释的 provider 数量, 字段不完整数量, 是否仍含占位符)。只做轻量文本扫描。"""
    if not path.exists() or not path.is_file():
        return 0, 0, False
    lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
    in_web_search = False
    in_providers = False
    items: list[dict[str, str]] = []
    current: dict[str, str] | None = None
    placeholder = False
    for raw in lines:
        stripped = raw.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if "填写" in stripped:
            placeholder = True
        indent = len(raw) - len(raw.lstrip(" "))
        if indent == 0:
            in_web_search = stripped == "web-search:"
            in_providers = False
            current = None
            continue
        if not in_web_search:
            continue
        if stripped == "providers:":
            in_providers = True
            continue
        if not in_providers:
            continue
        if stripped.startswith("- "):
            current = {}
            items.append(current)
            body = stripped[2:]
            if ":" in body:
                key, value = body.split(":", 1)
                current[key.strip()] = value.strip().strip("'\"")
        elif current is not None and ":" in stripped:
            key, value = stripped.split(":", 1)
            current[key.strip()] = value.strip().strip("'\"")
    invalid = 0
    for item in items:
        if not item.get("provider") or not item.get("api-base") or not item.get("api-key"):
            invalid += 1
    return len(items), invalid, placeholder


def main() -> int:
    args = sys.argv[1:]
    skip_host_files = "--skip-host-files" in args
    env_arg = None
    for index, arg in enumerate(args):
        if arg == "--env-file" and index + 1 < len(args):
            env_arg = args[index + 1]

    repo_root = Path(__file__).resolve().parents[1]
    env_path = Path(env_arg) if env_arg else repo_root / ".env"
    errors: list[str] = []
    warnings: list[str] = []

    def fail(message: str) -> None:
        errors.append(message)

    def warn(message: str) -> None:
        warnings.append(message)

    if not env_path.exists() or not env_path.is_file():
        print(f"FAIL 未找到环境变量文件：{env_path}")
        print("请先执行：cp docs/dev-ops/prod/env.example .env && chmod 600 .env")
        return 1

    env = read_env(env_path)
    if not env:
        print(f"FAIL {env_path.name} 为空或格式不正确")
        return 1
    if os.name != "nt":
        try:
            if env_path.stat().st_mode & 0o077:
                warnings.append(f"{env_path.name} 权限过宽，建议 chmod 600")
        except OSError:
            pass

    required_keys = [
        "MYSQL_DATABASE",
        "MYSQL_USER",
        "MYSQL_PASSWORD",
        "MYSQL_ROOT_PASSWORD",
        "MYSQL_URL",
        "AUTH_JWT_SECRET",
        "APP_CORS_ALLOWED_ORIGINS",
        "LLM_BASE_URL",
        "LLM_API_KEY",
        "LLM_MODEL",
        "AI_AGENT_MATERIAL_BRIDGE_TOKEN",
        "PGVECTOR_DB",
        "PGVECTOR_URL",
        "PGVECTOR_USER",
        "PGVECTOR_PASSWORD",
        "MINIO_ROOT_USER",
        "MINIO_ROOT_PASSWORD",
        "RABBITMQ_USER",
        "RABBITMQ_PASSWORD",
    ]
    for key in required_keys:
        value = env.get(key, "")
        if key not in env:
            fail(f"缺少键 {key}")
        elif not value.strip():
            fail(f"{key} 为空（可能编辑后没有保存 .env）")
        elif is_placeholder(value):
            fail(f"{key} 仍是模板占位值")

    jwt_secret = env.get("AUTH_JWT_SECRET", "")
    if jwt_secret and not is_placeholder(jwt_secret) and len(jwt_secret) < 32:
        fail("AUTH_JWT_SECRET 长度不足 32 字符")

    admin_login = env.get("AUTH_BOOTSTRAP_ADMIN_LOGIN_NAME", "").strip()
    admin_password = env.get("AUTH_BOOTSTRAP_ADMIN_PASSWORD", "").strip()
    if admin_login and (not admin_password or is_placeholder(admin_password)):
        fail("已配置 AUTH_BOOTSTRAP_ADMIN_LOGIN_NAME 时 AUTH_BOOTSTRAP_ADMIN_PASSWORD 必须填写且不能是占位值")
    if admin_password and not is_placeholder(admin_password) and (not admin_login or is_placeholder(admin_login)):
        fail("已配置 AUTH_BOOTSTRAP_ADMIN_PASSWORD 时 AUTH_BOOTSTRAP_ADMIN_LOGIN_NAME 必须填写")
    if not admin_login and not admin_password:
        warn("未配置引导管理员；账号表为空时不会自动创建管理员")

    minio_password = env.get("MINIO_ROOT_PASSWORD", "")
    if minio_password and not is_placeholder(minio_password) and len(minio_password) < 8:
        fail("MINIO_ROOT_PASSWORD 至少 8 个字符")

    if env.get("RABBITMQ_USER", "").strip().lower() == "guest":
        fail("RABBITMQ_USER 不能是 guest（RabbitMQ 默认只允许 guest 从容器回环登录）")
    if env.get("RABBITMQ_PASSWORD", "").strip().lower() == "guest":
        fail("RABBITMQ_PASSWORD 不能沿用默认 guest")

    mysql_db = env.get("MYSQL_DATABASE", "")
    mysql_url_db = database_from_jdbc(env.get("MYSQL_URL", ""), "jdbc:mysql://")
    if mysql_db and mysql_url_db and mysql_db != mysql_url_db:
        fail("MYSQL_URL 中的库名与 MYSQL_DATABASE 不一致")

    pg_db = env.get("PGVECTOR_DB", "")
    pg_url_db = database_from_jdbc(env.get("PGVECTOR_URL", ""), "jdbc:postgresql://")
    if pg_db and pg_url_db and pg_db != pg_url_db:
        fail("PGVECTOR_URL 中的库名与 PGVECTOR_DB 不一致")

    if env.get("PGVECTOR_TABLE_NAME", "vector_store").strip() == "vector_store_test":
        fail("PGVECTOR_TABLE_NAME 不能使用 vector_store_test")

    if not truthy(env.get("AUTH_REFRESH_COOKIE_SECURE", "true")):
        fail("AUTH_REFRESH_COOKIE_SECURE 在生产必须为 true")

    if truthy(env.get("AUTH_REGISTRATION_ENABLED", "true")) and not truthy(
        env.get("AUTH_REGISTRATION_ALLOW_IN_PROD", "false")
    ):
        fail("开放注册时 AUTH_REGISTRATION_ALLOW_IN_PROD 必须为 true")

    origins = [item.strip() for item in env.get("APP_CORS_ALLOWED_ORIGINS", "").split(",") if item.strip()]
    if not origins:
        fail("APP_CORS_ALLOWED_ORIGINS 不能为空")
    for origin in origins:
        lowered = origin.lower()
        if "*" in origin:
            fail("APP_CORS_ALLOWED_ORIGINS 不能包含通配符")
        if "localhost" in lowered or "127." in lowered or "::1" in lowered:
            fail("APP_CORS_ALLOWED_ORIGINS 不能包含本机或回环地址")

    code_exec = truthy(env.get("CODE_EXECUTION_ENABLED", "false"))
    code_interp = truthy(env.get("CODE_INTERPRETER_ENABLED", "false"))
    desktop = truthy(env.get("DESKTOP_CONTROL_ENABLED", "false"))
    bridge_token = env.get("AI_AGENT_MATERIAL_BRIDGE_TOKEN", "")
    if (code_exec or code_interp or desktop) and (not bridge_token or is_placeholder(bridge_token)):
        fail("开启代码执行/代码解释器/桌面接管时必须填写 AI_AGENT_MATERIAL_BRIDGE_TOKEN")
    elif bridge_token and not is_placeholder(bridge_token) and len(bridge_token) < 16:
        warn("AI_AGENT_MATERIAL_BRIDGE_TOKEN 偏短，建议至少 24 字节随机值")

    if desktop and not code_exec:
        fail("DESKTOP_CONTROL_ENABLED=true 时必须同时 CODE_EXECUTION_ENABLED=true")

    if code_exec or code_interp:
        e2b_key = env.get("E2B_API_KEY", "").strip()
        if not e2b_key or is_placeholder(e2b_key):
            fail("开启代码执行/代码解释器时必须填写 E2B_API_KEY")
        if env.get("CODE_SANDBOX_BACKEND", "e2b").strip().lower() != "e2b":
            warn("CODE_SANDBOX_BACKEND 不是 e2b，生产代码执行将不会使用 E2B 云沙箱")
        if not env.get("E2B_TEMPLATE", "").strip():
            fail("E2B_TEMPLATE 为空")

    storage_type = env.get("AI_AGENT_ARTIFACT_STORAGE_TYPE", "local_artifact_storage").strip()
    s3_enabled = truthy(env.get("AI_AGENT_ARTIFACT_S3_ENABLED", "false"))
    if storage_type not in {"local_artifact_storage", "s3_object_storage"}:
        fail("AI_AGENT_ARTIFACT_STORAGE_TYPE 只能是 local_artifact_storage 或 s3_object_storage")
    if storage_type == "s3_object_storage" and not s3_enabled:
        fail("AI_AGENT_ARTIFACT_STORAGE_TYPE=s3_object_storage 时必须开启 AI_AGENT_ARTIFACT_S3_ENABLED")
    if s3_enabled:
        for key in ("AI_AGENT_ARTIFACT_S3_ENDPOINT", "AI_AGENT_ARTIFACT_S3_BUCKET"):
            if not env.get(key, "").strip():
                fail(f"开启 S3 时 {key} 不能为空")
        custom_access = env.get("AI_AGENT_ARTIFACT_S3_ACCESS_KEY", "").strip()
        custom_secret = env.get("AI_AGENT_ARTIFACT_S3_SECRET_KEY", "").strip()
        if custom_access and custom_access != env.get("MINIO_ROOT_USER", "").strip():
            fail("自定义 AI_AGENT_ARTIFACT_S3_ACCESS_KEY 与 MINIO_ROOT_USER 不同；compose 未创建该 MinIO 用户")
        if custom_secret and custom_secret != minio_password:
            fail("自定义 AI_AGENT_ARTIFACT_S3_SECRET_KEY 与 MINIO_ROOT_PASSWORD 不同；compose 未创建该 MinIO 用户")

    if truthy(env.get("E2B_ALLOW_PUBLIC_TRAFFIC", "false")):
        warn("E2B_ALLOW_PUBLIC_TRAFFIC=true：noVNC 桌面地址公开可访问，持有链接者即可操作沙箱桌面")

    if not env.get("ADAPTER_HOST_SECRET", "").strip():
        warn("ADAPTER_HOST_SECRET 为空：仅适用于 adapter-host 与 Java 同容器的回环调用")

    if truthy(env.get("AI_AGENT_BROWSER_ENABLED", "true")) and not env.get("KERNEL_API_KEY", "").strip():
        warn("KERNEL_API_KEY 为空：agent_browser 工具不会装配（不影响本机浏览器 Relay）")

    if not env.get("IMAGE_GENERATION_API_KEY", "").strip() or not env.get("IMAGE_GENERATION_BASE_URL", "").strip():
        warn("IMAGE_GENERATION_* 未填全：图片生成工具会返回未配置")
    if not env.get("OCR_TYPE", "").strip():
        warn("OCR_TYPE 为空：image_ocr 会返回未配置")
    if not env.get("RERANK_BASE_URL", "").strip():
        warn("RERANK_BASE_URL 为空：RAG 检索自动降级为 RRF 粗排")

    repo_files = [
        "docker-compose.prod.yml",
        "deploy.sh",
        "docs/dev-ops/prod/nginx.conf",
        "docs/dev-ops/prod/pgvector-init.sql",
        "docs/dev-ops/prod/mysql-archived-at.sql",
        "docs/dev-ops/prod/minio/Dockerfile",
        "docs/dev-ops/prod/minio-mc/Dockerfile",
        "docs/dev-ops/mysql/sql/whatuwish-schema.sql",
        "docs/dev-ops/prod/application-prod.yml.example",
        "docs/dev-ops/prod/python-application.local.yaml.example",
        "WhatUWish-app/Dockerfile.prod",
        "WhatUWish-tools-python/Dockerfile",
        "frontend/Dockerfile",
    ]
    for relative in repo_files:
        if not (repo_root / relative).exists():
            fail(f"仓库缺少部署必需文件 {relative}（确认已 git pull 到最新提交）")

    if not skip_host_files:
        config_dir = Path(env.get("WHATUWISH_CONFIG_DIR", "/opt/whatuwish/config"))
        cert_dir = Path(env.get("WHATUWISH_CERT_DIR", "/opt/whatuwish/certs"))
        prod_yml = config_dir / "application-prod.yml"
        local_yaml = config_dir / "application.local.yaml"
        if not prod_yml.is_file() or prod_yml.stat().st_size == 0:
            fail(f"缺少 {prod_yml}（从 docs/dev-ops/prod/application-prod.yml.example 复制）")
        if not local_yaml.is_file() or local_yaml.stat().st_size == 0:
            fail(f"缺少 {local_yaml}（从 docs/dev-ops/prod/python-application.local.yaml.example 复制）")
        else:
            provider_count, invalid_providers, placeholder = check_local_search_config(local_yaml)
            if provider_count < 1:
                fail(f"{local_yaml} 的 web-search.providers 未配置任何未注释的 Provider")
            elif invalid_providers:
                fail(f"{local_yaml} 中有 {invalid_providers} 个 Provider 缺少 provider/api-base/api-key")
            if placeholder:
                fail(f"{local_yaml} 仍有未替换的“填写”占位符")
        for cert in ("fullchain.pem", "privkey.pem"):
            path = cert_dir / cert
            if not path.is_file() or path.stat().st_size == 0:
                fail(f"缺少证书文件 {path}")

    for message in errors:
        print(f"FAIL {message}")
    for message in warnings:
        print(f"WARN {message}")

    print(
        f"\n检查完成：{len(errors)} 项失败，{len(warnings)} 项警告。"
        + (
            "通过；可提交后由 GitHub Actions CD（whatuwish-cd-build.yml）构建 GHCR 镜像并调用 deploy.sh 部署，"
            "服务器不再执行 docker compose build。"
            if not errors
            else "请先修复 FAIL 项。"
        )
    )
    return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
