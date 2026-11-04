## Why

第一、第二包已让 Agent 取得并处理会话材料，但还不能运行 Python 对真实数据做计算、制图和生成文件。3A 需要先建立可验证的单次受控执行链，为后续多步自由分析提供可靠基础。

## What Changes

- 搬运新版 master 当前默认装配的 `code_execution` 核心执行链，提供单次 Python 源码执行、语法诊断、stdout/stderr、结果及超时反馈。
- Java 将调用绑定当前 Run 和会话工作区；模型仅使用相对路径访问已授权的 `inputs/`，新文件仅从 `outputs/` 采集。
- 自动持久化本次生成或修改且通过校验的文件，经现有 Artifact Ledger、Content API 与 Runtime Event/Replay 交付。
- 对本地开发后端与生产隔离后端分别明确能力和部署条件；验证越界访问、超时、失败及产物登记失败。
- 3B 的多步 `code_interpreter`、3C 的搜索来源材料接入均不属于本变更。

## Capabilities

### New Capabilities

- `controlled-code-execution`: 会话材料上的单次受控 Python 执行、模型观察、产物登记与安全交付。

### Modified Capabilities

无。

## Impact

- Java Agent 工具集合、Python 工具服务与受控执行进程、会话工作区、Artifact 登记、Ledger 和运行事件。
- 新版 master `CodeExecutionTool`、`direct_code_execution.py`、沙箱执行器/runner/权限策略及相关测试是主要搬运来源；其文件目录、URL 输入和上传方式需适配本项目。
- 生产部署需提供真实隔离后端、资源限额和服务间认证；本地子进程只用于受控开发验证。
