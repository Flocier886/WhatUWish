## Context

本项目已有会话级 `inputs/`、`outputs/` 工作区、经密钥认证的 Java/Python 材料桥、`MaterialTool` 批量产物登记和 Live/Replay；但无代码执行工具。新版 master 默认主工具集合使用 `CodeExecutionTool` + `direct_code_execution.py` + `PythonSandboxExecutor`，后端可选 local/E2B。master 的 `code_interpreter` 是另一条多步 Agent 链，属于 3B。

## Goals / Non-Goals

**Goals:** 单次源码执行；真实会话文件访问；有界 stdout/stderr 与语法、运行时、超时诊断；新文件自动登记和安全交付；本地开发与生产隔离部署条件明确。

**Non-Goals:** 多步 `CIAgent`、任意 URL/绝对路径导入、浏览器/网络访问、安装 Python 包、全套 shell 命令、搜索来源授权桥。

## Decisions

1. 以 master `code_execution` 参数和执行生命周期为基础搬 Python runner、policy、执行器及测试。Java 侧复用本项目已受控的材料工具 HTTP/Artifact 桥，在模型目录单独暴露 `code_execution`；保留 master 的 `source`、可选 `inputs` 与 `timeoutSeconds`，内部注入 workspace/session/toolCallId。master 的 `fileNames`、`files`、`workspaceRoot`、`ownerKey`、`resetWorkspace`、`permissionProfile`、`workspaceFile`、`memoryBytes`、`importTier` 不对模型开放；后两项在 master 直接执行链未见落实执行限制。
2. 工作区文件读取仍由本项目 `RunWorkspaceService` 授权和物化。Python 接受 Java 注入的可信根；执行时以会话根为 cwd。本地执行继续保护 `inputs/` 物化副本；E2B 沿用 master 的可编辑工作区模型，只上传当前授权输入与已有输出，每次执行前刷新授权输入，远端其它临时文件不回传，只有 `outputs/` 的有效变更可登记。候选文件经过相对路径、非 symlink、数量/大小、实际字节校验后，由现有 Content Port 和 Artifact Ledger 批量登记；只有已登记 ID 进入 observation、Live 和 Replay。
3. 复用现有服务间密钥入口。执行器必须在独立 Python 子进程或 E2B 中运行，API 线程不直接 `exec`。本地后端仅用于显式启用的受控开发；E2B 采用 master 的沙箱执行与文件同步，按本站会话归属复用并暂停。3A 不用桌面能力，因此获取沙箱时跳过 master 的 Chromium 启动。服务端固定执行上限，模型不可放大；代码运行和共享工作区写入需要同会话互斥。生产网络与资源策略须按实际部署另行确认，不以个人开发测试代替生产验收。
4. Python 结果将状态、语法诊断、stdout/stderr、截断标志、耗时及文件候选分开返回；Java 形成限长、隐藏内部路径的 observation。运行失败但已写入的合法文件可登记为部分产物；任一持久化/登记失败时撤回整批未确认声明，保留失败事实。
5. 利用现有通用工具运行事实、Artifact Event 和 Reader，不为 3A 新建动态阶段专属数据表或前端 Renderer。3A 验收包含已知 Live 终态 artifactIds 与 Replay 一致性检查。

## Risks / Trade-offs

- [master local runner 的 `python -I` 不构成强隔离，权限开关默认关闭] → 仅在显式开发配置使用 local；生产使用独立沙箱，并以越界、网络、资源用例验证实际部署。
- [master 按 `input/` 和整个工作区扫描会误收本项目 `inputs/` 或旧文件] → 限定 `outputs/` 且按执行前后快照采集变更，再由 Java 校验。
- [ReAct 同轮工具可并发，单个 Run 的工作区锁不约束工具调用] → 对会话写入类调用实施串行或互斥，避免运行中修改/登记同一文件。
- [E2B 的可编辑副本可能在调用之间留下变化] → 每次执行前从本地授权输入刷新；不把远端 `inputs/` 或临时文件回传，原件仍由 Content Store 与会话文件记录管理。
- [E2B 与 Java/Python 共享工作区需要同步，文件限额与真实隔离依赖部署] → 用原字节和失败注入验证回传；个人开发验证不宣称生产网络与资源策略已验收。

## Migration Plan

默认关闭 `code_execution`；部署 Python 执行依赖和沙箱配置后先启动服务，再按环境启用 Java 工具。回退只需关闭工具开关，已有 Artifact 与 Replay 继续由现有文件服务读取。

## Open Questions

生产 E2B 凭据、模板及网络出站策略依实际部署确定；这些是生产验收前提，不影响本地开发与定向验证。
