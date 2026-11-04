# 3A 新版 master 搬运核对

参考源码：`D:/JavaStudy/ai-agent-master-02/ai-agent-master`。

| master 入口 | 搬运决定 | 本项目差异 |
| --- | --- | --- |
| `Reactor-agent-domain/.../CodeExecutionTool.java` | 沿用 `code_execution` 名称、源码说明、单次执行结果语义；Java 工具层复用已有材料桥与 Artifact 登记。 | 本项目工具接口、身份、Ledger 和 Content Port 不同；不搬 OSS URL、`file` 打印事件和宿主绝对路径参数。 |
| `reactor_tool/tool/direct_code_execution.py` | 搬其准备、AST 语法检查、执行、结果聚合与本次文件快照顺序。 | 替换 URL 下载/OSS 上传为会话 `inputs/`/`outputs/` 和 Java 持久化；不接受模型指定 workspaceRoot。 |
| `python_sandbox_executor.py`、`python_sandbox_runner.py` | 搬本地隔离进程、超时终止、stdout/stderr/结果采集和变更文件识别。 | 默认采集排除目录 `input/` 改为 `inputs/`；仅采 `outputs/`；本地模式非生产强隔离。 |
| `code_interpreter_policy.py`、`code_interpreter_runtime_guard.py` | 搬权限策略和运行时检查，固定本阶段 workspace profile。 | master 相关校验开关默认关闭；本阶段必须在受控服务启用，且生产仍依赖真正沙箱。 |
| `e2b_sandbox_backend.py`、`sandbox_backend_config.py`、`user_sandbox_manager.py`、E2B 同步模块 | 搬 E2B 后端与工作区同步、会话管理。 | 对齐本项目 `inputs/` 和 `outputs/`；真实 E2B 凭据、模板及隔离需部署验收。 |
| `model/protocal.py` 的 `CodeExecutionRequest` | 仅保留 `source`、`inputs`、受限 `timeoutSeconds` 为模型参数。 | `fileNames`、`files`、`workspaceRoot`、`resetWorkspace`、`ownerKey` 等由服务端决定或不支持；`memoryBytes`、`importTier` 在已核对主链未见实际执行限制，暂不宣称其能力。 |
| `tests/test_direct_code_execution.py`、`test_python_sandbox_executor.py`、`test_e2b_sandbox_backend.py` | 搬关键成功、错误、超时、产物、后端选择用例并按新接口适配。 | 增加本项目授权、Artifact Ledger 与 Live/Replay 合同验证。 |

master 默认 Agent 工具集合装配 `code_execution`，`code_interpreter` 多步链属于后续 3B。master 沙箱路由在 API/sandbox 进程角色下区分；本项目已有独立 Python 服务和已认证材料入口，3A 沿现有服务间边界接入。

真实 E2B 核对补记：master 的 `UserSandboxManager` 按 owner 复用并暂停沙箱，E2B `run_code` 不装本地 runner 的 I/O 守卫；其工作区是 Agent 可编辑的持续工作台，`input/` 不作为产物回传。本站 `inputs/` 是从 Content Store 物化的本地会话副本，E2B 再取得一份远端工作副本。远端副本可改，原件与本地副本不回写；每次调用前刷新授权输入以免上次修改影响下次读取。本站只把 `outputs/` 的有效变化交给 Artifact Ledger，远端临时文件不导致整次执行失败。3A 没有桌面功能，因此复用 master 管理器时跳过桌面 Chromium 启动；按会话而非稳定用户 ID 归属沙箱。
