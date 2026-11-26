---
description: 顺序执行项目验证（Java 编译 → 前端类型检查与单测 → Python 单测 → OpenSpec），输出四态结果
---

按下面的顺序执行验证，逐步记录结果。只报告，不自动修复任何失败。

## 执行前

1. 在仓库根目录运行 `git status --porcelain`，把工作树状态作为第一条证据记录（不要清理、不要 stash、不要还原）。
2. 不启动、不重启任何共享服务（MySQL、MinIO、Python 18081、模型网关）；不执行 DDL/DML；不运行 `mvn clean`。

## 步骤

1. **Java 编译**
   `mvn -o -q -DskipTests test-compile`
2. **前端类型检查与单测**
   `cd frontend && npm run build`（含 `tsc -b` 类型检查），然后 `npx vitest run`
3. **Python 单测**
   `cd WhatUWish-tools-python && ./.venv/Scripts/python.exe -m pytest app/tests -q`（优先用项目 venv；没有 venv 时退回 `python -m pytest app/tests -q`，缺依赖记 `BLOCKED`）
4. **OpenSpec 校验**
   `openspec validate --all`

## 状态定义

每一步只使用以下四种状态之一：

| 状态 | 含义 |
| --- | --- |
| `PASS` | 命令实际执行且退出码为 0 |
| `FAIL` | 命令实际执行且退出码非 0；附失败摘要（首个错误/失败用例名） |
| `BLOCKED` | 缺少外部依赖或环境（如未安装依赖、端口/服务不可用、离线仓库缺包），无法执行 |
| `NOT_RUN` | 明确没有执行（被跳过或用户要求跳过） |

- 不得把“文件存在”“配置里有”“上次跑过”当成 `PASS`。
- 超时、命令不可用、权限拒绝一律如实记录，不得伪造通过。
- 环境缺失导致的失败归为 `BLOCKED`，不归因于产品代码。

## 输出格式

最后输出一张汇总表，每行一步：

| 步骤 | 状态 | 命令 | 证据 |
| --- | --- | --- | --- |
| Java 编译 | PASS/FAIL/BLOCKED/NOT_RUN | `mvn -o -q -DskipTests test-compile` | 退出码 + 失败摘要（如有） |

表后补充：工作目录、耗时异常、失败归因（`product-defect` / `test-defect` / `environment-missing` / `contract-drift`）、未覆盖范围与建议下一步。整体结论取最差状态（任一 `FAIL` 即整体 `FAIL`；无 `FAIL` 但有 `BLOCKED` 即整体 `BLOCKED`）。
