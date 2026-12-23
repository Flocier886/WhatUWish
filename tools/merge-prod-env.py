#!/usr/bin/env python3
"""按 env.example 的章节结构整理 .env：补齐缺失键、保留已有密码/Key，不打印任何值。

用法：
    python3 tools/merge-prod-env.py [--full-capabilities] [.env]

行为：
- 以 docs/dev-ops/prod/env.example 的章节顺序生成干净的 .env；
- 已有键保留原值，缺失键按所属章节插入，不再堆到文件末尾；
- --full-capabilities 把非密钥功能开关同步为“全功能开启”默认值；
- 修改前备份为 .env.bak.<时间>；模板外自定义的键放在文末单独一节。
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

    existing_values: dict[str, str] = {}
    existing_order: list[str] = []
    for line in env_path.read_text(encoding="utf-8").splitlines():
        match = KEY_LINE.match(line.strip())
        if match and match.group(1) not in existing_values:
            existing_values[match.group(1)] = match.group(2)
            existing_order.append(match.group(1))

    template_lines = template_path.read_text(encoding="utf-8").splitlines()
    template_keys: set[str] = set()
    output: list[str] = []
    added: list[str] = []
    updated: list[str] = []

    for line in template_lines:
        match = KEY_LINE.match(line.strip())
        if not match:
            output.append(line)
            continue
        key, default_value = match.group(1), match.group(2)
        template_keys.add(key)
        if key in existing_values:
            value = existing_values[key]
        else:
            value = default_value
            added.append(key)
        if full_capabilities and key in FULL_CAPABILITY_DEFAULTS:
            wanted = FULL_CAPABILITY_DEFAULTS[key]
            if value != wanted:
                value = wanted
                updated.append(key)
        output.append(f"{key}={value}")

    extra = [key for key in existing_order if key not in template_keys]
    if extra:
        output.append("")
        output.append("# ===== 模板未定义的自定义键（保留原值） =====")
        for key in extra:
            output.append(f"{key}={existing_values[key]}")

    new_content = "\n".join(output) + "\n"
    original = env_path.read_text(encoding="utf-8")
    if new_content == original and not added and not updated:
        print("没有需要补齐或更新的键。")
        return 0

    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    backup = env_path.with_name(f"{env_path.name}.bak.{stamp}")
    shutil.copy2(env_path, backup)
    env_path.write_text(new_content, encoding="utf-8")

    print(f"已备份到 {backup.name}")
    print("已按 env.example 章节重新整理 .env（已有值未改动）。")
    if added:
        print(f"补齐 {len(added)} 个缺失键，已放入对应章节：")
        for key in added:
            print(f"  {key}")
    if updated:
        print(f"更新 {len(updated)} 个能力开关：")
        for key in updated:
            print(f"  {key}={FULL_CAPABILITY_DEFAULTS[key]}")
    if extra:
        print(f"保留 {len(extra)} 个模板外自定义键在文末。")
    print("请打开 .env 检查新增占位值，尤其是 MINIO_ROOT_PASSWORD、PGVECTOR_PASSWORD、E2B_API_KEY 等。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
