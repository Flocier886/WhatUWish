#!/usr/bin/env python3
"""把生产 env 模板里新增的键补进现有 .env，不覆盖已有密钥/值，不打印任何值。

用法：
    python3 tools/merge-prod-env.py [--full-capabilities] [.env]

--full-capabilities 还会把“全功能开启”相关的非密钥开关改成新默认值
（例如之前模板写入的 CODE_EXECUTION_ENABLED=false）；不会动任何密码/API Key。
"""

from __future__ import annotations

import re
import shutil
import sys
from datetime import datetime
from pathlib import Path

KEY_LINE = re.compile(r"^([A-Z0-9_]+)=(.*)$")

FULL_CAPABILITY_DEFAULTS = {
    "CODE_EXECUTION_ENABLED": "true",
    "CODE_INTERPRETER_ENABLED": "true",
    "DESKTOP_CONTROL_ENABLED": "true",
    "E2B_ALLOW_PUBLIC_TRAFFIC": "true",
    "AI_AGENT_OPENCLI_ENABLED": "true",
    "AI_AGENT_BROWSER_RELAY_ENABLED": "true",
    "AI_AGENT_BROWSER_ENABLED": "true",
    "AI_AGENT_HOST_CLI_ENABLED": "true",
    "AI_AGENT_ARTIFACT_STORAGE_TYPE": "s3_object_storage",
    "AI_AGENT_ARTIFACT_S3_ENABLED": "true",
    "AI_AGENT_ARTIFACT_S3_ENDPOINT": "http://minio:9000",
    "AI_AGENT_ARTIFACT_S3_BUCKET": "ai-agent-artifacts",
    "RABBITMQ_LISTENER_AUTO_STARTUP": "true",
}


def main() -> int:
    repo_root = Path(__file__).resolve().parents[1]
    args = [a for a in sys.argv[1:] if a != "--full-capabilities"]
    full_capabilities = "--full-capabilities" in sys.argv[1:]
    env_path = Path(args[0]) if args else repo_root / ".env"
    template_path = repo_root / "docs/dev-ops/prod/env.example"
    if not env_path.exists():
        print(f"未找到 {env_path}，请先从 docs/dev-ops/prod/env.example 复制并填写。")
        return 1
    if not template_path.exists():
        print(f"未找到模板 {template_path}")
        return 1

    original = env_path.read_text(encoding="utf-8")
    lines = original.splitlines()
    existing_keys = {m.group(1) for m in (KEY_LINE.match(line.strip()) for line in lines) if m}

    added: list[str] = []
    for line in template_path.read_text(encoding="utf-8").splitlines():
        match = KEY_LINE.match(line.strip())
        if not match:
            continue
        key = match.group(1)
        if key not in existing_keys:
            added.append(line)
            existing_keys.add(key)

    updated_keys: list[str] = []
    if full_capabilities:
        rewritten: list[str] = []
        for line in lines:
            match = KEY_LINE.match(line.strip())
            if match and match.group(1) in FULL_CAPABILITY_DEFAULTS:
                key = match.group(1)
                want = FULL_CAPABILITY_DEFAULTS[key]
                if match.group(2) != want:
                    line = f"{key}={want}"
                    updated_keys.append(key)
            rewritten.append(line)
        lines = rewritten

    if not added and not updated_keys:
        print("没有缺失的键，也没有需要更新的能力开关。")
        return 0

    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    backup = env_path.with_name(f"{env_path.name}.bak.{stamp}")
    shutil.copy2(env_path, backup)

    output = "\n".join(lines)
    if added:
        if not output.endswith("\n"):
            output += "\n"
        output += "\n# ===== 以下为自动补齐的模板键，请把占位值改成真实值 =====\n"
        output += "\n".join(added) + "\n"
    env_path.write_text(output, encoding="utf-8")

    print(f"已备份到 {backup.name}")
    if updated_keys:
        print(f"更新 {len(updated_keys)} 个能力开关（未动密码/Key）：")
        for key in updated_keys:
            print(f"  {key}={FULL_CAPABILITY_DEFAULTS[key]}")
    if added:
        print(f"补齐 {len(added)} 个键（原有值未改动）：")
        for line in added:
            print("  " + line.split("=", 1)[0])
    print("请打开 .env 检查新增占位值，尤其是 MINIO_ROOT_PASSWORD、PGVECTOR_PASSWORD、E2B_API_KEY 等。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
