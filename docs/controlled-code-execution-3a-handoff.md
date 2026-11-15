# 3A 受控代码执行交接（2026-11-04）

当前本机启动配置已在 2026-11-13 核查：材料桥令牌和 Python 代码执行开关可由两端各自的本机私密文件提供，无需每次设置进程环境变量。以下原始阶段操作记录应结合 `docs/local-runtime-readiness-audit-2026-11-13.md` 阅读。

本阶段按 `openspec/changes/add-controlled-code-execution-3a/` 实施。任务进度 **10/10**；本地开发闭环、真实 E2B Python 执行和 Python HTTP 断线取消已验证。生产策略与用户最终验收尚未完成；提交状态以 Git 为准，尚未推送或归档。参考源码、依赖和差异见变更内的 `master-migration-audit.md`。

## 已验证的完成事实

- 以新版 master 的 `direct_code_execution.py`、`python_sandbox_executor.py`、runner、权限策略和 E2B 后端为基础搬运；按本站 `inputs/`、`outputs/` 和材料桥合同适配。Java 在会话工作区就绪且显式启用时暴露 `code_execution`；模型只见 `source`、`inputs`、`timeoutSeconds`，工作区和授权文件由 Java 注入。主工具集合与同轮调用顺序已适配。
- Python 端点要求材料桥密钥，执行源码最长 100,000 字符，注入变量最长 32,000 字符，超时 1 到 120 秒；授权输入单文件 32 MiB、合计 64 MiB；输出最多 40 个，单文件 32 MiB、合计 64 MiB。候选只来自本次新增或修改的 `outputs/` 普通文件，附 SHA-256；Java 按真实字节复核后写 Content Store，经 Ledger 批量登记，失败时补偿未登记对象。失败前合法产物可作为部分产物登记，模型只收到确认的 Artifact ID。
- 本地执行器在独立子进程中运行，受静态和运行时路径校验约束；授权输入的原字节保持不变。Java Run 中断后不再登记产物；Python HTTP 路由监听 ASGI `http.disconnect` 并取消执行。真实 socket 断线测试在已生成启动标记后断开，延迟文件未写出；直接取消单测也验证了本地 runner 终止且不声明迟到产物。E2B 假沙箱同步合同验证了仅上传授权输入及已有输出、仅下载输出并校验实际字节预算；这不等同于真实 E2B 隔离验收。
- 真实 Agent Run `d7a86071-7fc7-423e-b564-133d1610202b` 使用上传的 CSV 与 Excel，调用 `code_execution` 得到 stdout `5 10 15`，生成 `code-3a-summary.csv`。Artifact `01dbd94a-0c2d-45b6-a9b3-04c2381245d1` 在 Live 与 Replay 均可见；metadata、Reader 预览、下载均为 HTTP 200，下载文件包含 CSV/Excel 两行汇总。当前 dev 配置沿用已部署的对象存储；不要把这次验收写成本地 Artifact Store 验收。
- 同一真实 Python HTTP 服务的受认证失败用例：语法错误 `code_syntax_error`、运行时错误 `code_runtime_error`、1 秒超时 `code_timeout`、越界读取 `code_permission_denied`，四者均无产物声明。Python `test_code_execution.py` 与 `test_material_bridge.py` 合计 40/40；Java `DefaultToolCollectionFactoryTest`、`MaterialToolOutputTest`、`RunWorkspaceServiceTest`、`ReActAgentToolBatchConcurrencyTest`、`CodeExecutionRunCompletedEventTest`、`MaterialFileAccessResolverTest` 合计 37/37；`package -DskipTests=true`、OpenSpec strict validate 和 `git diff --check` 通过。
- 使用开发者提供的 E2B API Key 已真实创建沙箱并运行。3A 沿用 master E2B 执行器、文件同步与用户沙箱管理器；因本阶段不启用桌面，仅在获取沙箱时跳过 Chromium 启动，并按本站会话归属复用。真实 E2B 测试 7/7：授权 CSV 计算与 `outputs/` 回传、远端 `inputs/` 副本可修改但本地副本原字节不变、第二次调用复用同一沙箱且重新读到授权原字节、未授权输入不上传、临时文件不回传、错误后的部分产物、超时和直接取消不声明迟到产物。新增真实 Uvicorn socket 断线用例：远端先写启动标记，客户端断开后沙箱被 kill 并失效，启动文件未回传本地。Python 定向回归 21/21。密钥只存已被 Git 忽略的 `config/application.local.yaml`，不写入规格、测试或交接。
- Java Runtime Event SSE 是 Run 的事件订阅：断开时关闭订阅，已派发的 Agent Run 仍继续，可在 Replay 查看终态；因此不能把浏览器 SSE 断线等同于 Python 工具 HTTP 请求取消。Python 工具 HTTP 断线才触发 E2B 执行取消。本站上传原件由 Content Store 管理，本地会话 `inputs/` 是物化副本，E2B 的 `inputs/` 是可编辑的远端工作副本；`outputs/` 是本站可持续编辑并交付的工作文件区。master 的 `skilloutput/{sessionId}` 是更开放的 Agent 持续工作台，其 E2B `input/` 也不作为产物回传。

## 本阶段尚未完成及完成条件

- 3A 实施任务 10/10 已完成，仍待用户审核与最终验收。Java 目前没有单独的用户主动取消 Run 入口；若后续增加，应另行定义其对 Python/E2B 执行的传播，而不改变现有 SSE 断开后 Run 继续的语义。
- master 的 E2B 模板包含桌面、浏览器、网络和更宽的数据处理依赖；本站当前真实测试使用 SDK 默认 `code-interpreter-v1` 模板，没有构建 master 的桌面模板。生产使用前仍需按实际部署决定模板、网络出站与资源预算，并验证对应能力。当前测试只证明个人开发环境中的 E2B 调用与数据边界，不能宣称生产策略已验收。
- 用户代码审核、最终验收、推送和 OpenSpec 归档尚未进行；提交状态以 Git 为准。

## 阶段外问题

- 3B 的多步 `CIAgent`/`code_interpreter`、3C 的搜索来源材料授权桥、平台原生搜索、更多格式交付均按总路线另行立项；3A 的单次执行不代表多步自由分析已完成。
- 本次验收发现模型在工具未装配时如实拒绝执行；模型是否在 44 项工具目录中稳定选择正确工具是后续实际任务质量问题，不据一次成功宣称全覆盖。

## 已修复且不重复挂账的中间故障

- 首次验收 Java `Application.main` 未传递启动参数，`--conversation.code-execution.enabled=true` 被忽略，模型实际看不到工具。已传入 `args`，并增加 `AI_AGENT_CODE_EXECUTION_TOOL_ENABLED` 显式配置；重新打包后真实 Run 成功。
- 第一次重新打包时旧 Java 进程占用 jar，Spring Boot repackage 无法重命名；停止验收进程后重打包成功。这是验收过程故障，不是待开发功能。
- Python 失败路径丢失 stdout/stderr 截断标志、E2B 初始化目录沿用旧 `input/` 名称、Java 在中断/文件摘要变化时可能继续声明产物，均已修复并有定向用例。
- 第一版 Python 路由轮询 `Request.is_disconnected()` 未在真实 socket 断线测试中及时停止 runner，延迟文件仍写出；改为直接等待 ASGI `http.disconnect`，重新运行同类测试后延迟文件未写出。第一次断线测试源码导入 `time` 被权限策略拒绝，换用纯计算循环后才复现真正的断线问题。
- 首轮真实 E2B 验证发现远端副本可改写，曾尝试 Landlock、root 文件属主及一次一沙箱。重新对照 master 工作区后确认这是临时副本而非上传原件；这些过度限制已撤回。保留的必要适配是会话归属、跳过 3A 不需的桌面启动、每次刷新授权输入、只回传 `outputs/`。远端副本可编辑与本地原字节不变已有真实用例。
- 曾将 Java Runtime Event SSE 断线误当成 Agent Run 取消条件。核对 controller 派发和 emitter 退订后确认 Run 与订阅生命周期分离；现按真实语义记录，未为了错误验收条件给 Java 增加全局取消链。

## 部署与回退

1. Java 与 Python 共用 `AI_AGENT_MATERIAL_BRIDGE_TOKEN`，共享受控会话工作区；先安装 Python `requirements.txt` 并启动材料服务，再启动 Java。Java 开启 `AI_AGENT_CODE_EXECUTION_TOOL_ENABLED=true`；Python 开启 `AI_AGENT_CODE_EXECUTION_ENABLED=true`。
2. 受控本地开发需明确设置 `CODE_SANDBOX_BACKEND=local` 与 `AI_AGENT_CODE_EXECUTION_ALLOW_LOCAL=true`。这是宿主子进程模式，不属于可信多租户隔离；不要用于生产。E2B 开发验证可在被 Git 忽略的 `config/application.local.yaml` 的 `code-execution` 段填写 `backend: e2b` 和 `e2b-api-key`，部署环境仍可用 `CODE_SANDBOX_BACKEND`、`E2B_API_KEY` 覆盖。E2B 缺少凭据时不得回退本地执行；生产模板、网络与资源策略需独立确认。
3. Java 材料调用超时应大于单次执行上限及上传/回传开销，默认 180 秒；服务使用相同 Artifact 存储后端，保留已有 Reader、下载和 Replay 合同。关闭 Java 工具开关即可停止新调用，已登记产物仍由现有文件服务交付。
