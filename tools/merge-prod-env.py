#!/usr/bin/env python3
"""把生产 env 模板里新增的键补进现有 .env，不覆盖已有值，不打印任何值。

用法：
    python3 tools/merge-prod-env.py [.env]
"""

from __future__ import annotations

import re
import shutil
import sys
from datetime import datetime
from pathlib import Path

KEY_LINE = re.compile(r"^([A-Z0-9_]+)=(.*)$")


def main() -> int:
    repo_root = Path(__file__).resolve().parents[1]
    env_path = Path(sys.argv[1]) if len(sys.argv) > 1 else repo_root / ".env"
    template_path = repo_root / "docs/dev-ops/prod/env.example"
    if not env_path.exists():
        print(f"未找到 {env_path}，请先从 docs/dev-ops/prod/env.example 复制并填写。")
        return 1
    if not template_path.exists():
        print(f"未找到模板 {template_path}")
        return 1

    existing = env_path.read_text(encoding="utf-8")
    existing_keys = {m.group(1) for m in (KEY_LINE.match(line.strip()) for line in existing.splitlines()) if m}
    added: list[str] = []
    for line in template_path.read_text(encoding="utf-8").splitlines():
        match = KEY_LINE.match(line.strip())
        if not match:
            continue
        key = match.group(1)
        if key not in existing_keys:
            added.append(line)
            existing_keys.add(key)

    if not added:
        print("没有缺失的键，无需修改。")
        return 0

    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    backup = env_path.with_name(f"{env_path.name}.bak.{stamp}")
    shutil.copy2(env_path, backup)
    with env_path.open("a", encoding="utf-8") as handle:
        handle.write("\n# ===== 以下为自动补齐的模板键，请把占位值改成真实值 =====\n")
        for line in added:
            handle.write(line + "\n")

    print(f"已备份到 {backup.name}")
    print(f"补齐 {len(added)} 个键（原有值未改动）：")
    for line in added:
        print("  " + line.split("=", 1)[0])
    print("请打开 .env 检查上面补进来的占位值，尤其是 PGVECTOR_PASSWORD、E2B_*、CODE_* 等。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
