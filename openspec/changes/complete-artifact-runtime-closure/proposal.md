## Why

当前项目已经能够把工具显式声明的真实文件产物写入 `artifact_ledger`，但这只完成了落账，并未形成可被 Agent 使用的运行时闭环：产物没有统一的当次运行登记簿，LLM 不会稳定看到可引用的文件信息，最终回复无法选择应交付的文件，历史运行也无法仅依据账本恢复产物结果。

需要参考 `ai-agent-master` 的职责划分补齐这条闭环，使文件本体、运行时绑定、LLM 可见上下文和历史事实各有唯一职责，而不再依赖 Python 原始响应、临时工作区或工具扩展字段进行猜测。

## What Changes

- 新增正式的 artifact 存储生命周期：文件本体保存到按运行隔离的 artifact storage；数据库和 Java 运行时仅保存稳定引用与元数据，不把文件内容写入 ledger 或上下文。
- 新增 per-run artifact runtime registry，统一绑定“哪个 tool call 产生了哪个 artifact”，处理去重、可见性、来源和运行期查询；它是当前运行内生成产物来源的唯一事实源。
- 将现有的工具结果采集链路改为“标准化描述符 -> 存储确认/运行时登记 -> tool invocation 落账 -> artifact ledger 落账”，同时保留只接纳真实可复用对象的 artifact 准入规则。
- 新增 artifact context formatter，把当前工具产生的可见产物摘要和稳定 `artifactKey` 加入真实写回 ReAct 的 observation；不把完整文件内容或泛化的 structured output 拼入上下文。
- 新增最终产物选择协议：最终总结阶段可见所有可交付 artifact，并通过 `artifactKey` 选择需要交付的文件；未显式选择时按可见 output artifact 的受控回退规则处理。
- 新增 artifact read-back 与 replay：后续工具/LLM 按 artifactKey 或稳定存储引用按需读取；历史回放从 summary 选择结果和 artifact ledger 还原文本、文件列表与 artifact 引用。
- 清理或收敛已有仅负责“声明并落账”的临时对象和重复路径，使运行时 registry 成为唯一运行期来源，ledger 成为持久化历史事实。

## Capabilities

### New Capabilities

- `artifact-storage-lifecycle`：保存、寻址、读取和清理真实 artifact 文件本体，提供稳定存储引用与访问元数据。
- `artifact-runtime-registry`：在单次 Agent run 中注册、绑定、去重和查询工具产物，并以 registry 为运行期事实源写入 artifact ledger。
- `artifact-llm-context-and-selection`：向 ReAct observation 与最终总结上下文提供受控的 artifact 摘要、artifactKey 和最终产物选择能力。
- `artifact-replay-and-readback`：按 artifactKey/存储引用按需读取产物，并从 ledger 与最终回复恢复可交付产物结果。

### Modified Capabilities

- 无。当前 `openspec/specs/` 下没有可增量修改的正式 artifact 运行时规格；本次以新增规格建立正式行为契约。

## Impact

- 受影响的 Java 代码包括 `AgentContext`、`DefaultToolRunner`、ReAct/最终答复构建链路、现有 `runtime.artifact` 包、ledger 记录与回放查询服务。
- 受影响的 Python 工具包括 `artifact_save`、`file_write`、`skill_script_runner`、`artifact_read` 及其统一响应模型；Python 仍不得直接访问 ledger 数据库。
- 将新增本地 artifact storage 配置、运行结束后的清理/保留策略，以及 artifact 下载/预览 URL 的适配边界；不在本次引入对象存储服务或前端文件展示页面。
- 将补充运行时、存储、LLM 上下文、选择、回放和读回的 Java/Python 测试，并回归已有 ledger 语义测试。
