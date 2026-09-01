## 1. 读取边界审计与减法清理

- [x] 1.1 审计 `ArtifactRuntimeReadService`、`ArtifactStorageGateway`、`PythonArtifactStorageGateway`、`ArtifactStorageReadResult` 及其全仓调用点，确认不存在正式用户 API 对 Agent `artifact_read` 内容读取的依赖。
- [x] 1.2 将 `ArtifactRuntimeReadService` 收缩或重命名为仅负责当前/历史真实 Artifact 引用解析的服务；删除 `readCurrent`、`readHistorical` 与从 `structured.content` 读取正文的逻辑。
- [x] 1.3 删除无正式消费者的 `ArtifactStorageGateway`、`PythonArtifactStorageGateway` 和内容读取返回模型，并修复受影响的领域测试与 Spring 注入。
- [x] 1.4 为当前/历史引用解析增加测试：真实可见 Artifact 返回受控元数据，pseudo artifact 与 `deleted=true` Artifact 返回受控不可用结果且不泄露存储引用。

## 2. 显式产物准入与元数据质量

- [x] 2.1 审计 `ArtifactRuntimeCollector`、registry 与 ledger recorder 的准入路径，确认只解析 `artifacts`、`generatedArtifacts` 和 map 型 `artifactRefs`，并删除或修复任何从普通结果字段推断产物的遗留逻辑。
- [x] 2.2 为 `web_fetch`、`artifact_save`、`file_write`、`skill_script_runner` 与 `deep_search_tool` 审计 Artifact descriptor，补齐由产出工具拥有的 `contentSummary`、角色、可见性、来源、MIME、大小和稳定存储引用。
- [x] 2.3 补充 collector/registry/ledger 测试：显式真实产物可登记；普通 observation、LLM 文本、搜索候选和 `artifact_read` 读取结果不会形成伪产物；同一来源的重复声明只登记一次。
- [x] 2.4 补充失败语义测试：工具终态失败但已保存并显式声明的真实文件仍保留 Artifact 事实；未通过存储或元数据校验的候选不得落账。

## 3. 最终选择、Replay 与可用性一致性

- [x] 3.1 审计 `ArtifactSelectionParser`、最终 Run 结果装配和 History Replay 的调用链，收口为同一套 visible + output 候选过滤、显式选择和回退选择规则。
- [x] 3.2 实现或修复 `deleted=true` 在最终选择、历史回放和引用解析中的统一过滤；保留来源事实，但不将已删除对象投影为可交付或可读 Artifact。
- [x] 3.3 增加实时完成结果与 History Replay 的回归测试：显式选择、无选择回退、internal/intermediate 排除、删除 Artifact 排除和同一 Artifact 标识一致。
- [x] 3.4 增加 Runtime Event / Replay 安全回归测试，断言 `ARTIFACT_CREATED` 与最终结果仅包含受控元数据和关联标识，不包含正文、`storageKey`、`storageRef` 或本地路径。

## 4. 跨工具与真实运行验收

- [x] 4.1 运行并修复受影响的 Java 领域、应用层和 Runtime Event / History Replay 定向测试，覆盖 Artifact 准入、选择、删除与读取边界。
- [x] 4.2 运行并修复 Python 定向测试，覆盖完整 Artifact 保存、`web_fetch` 正文留在 Artifact、`artifact_read` 的 offset/limit observation，以及读取动作不创建新产物。
- [x] 4.3 在已配置中间件的真实环境执行 DeepSearch 或 `web_fetch` ReAct 流程，核对 MySQL Artifact Ledger、Live SSE、History Replay、最终 Artifact 选择与 LLM observation 的边界。
- [x] 4.4 执行前后端相关构建与静态检查，确认不再存在 Java 通过 Agent `artifact_read` 实现正文预览的生产路径。

## 5. 文档与提交交接

- [x] 5.1 更新 `docs/ledger-artifact-follow-up.md` 与当前前端/DeepSearch 交接文档，标记本次已完成的 Artifact Runtime 收口和后续文件服务/OSS、下载、预览、前端渲染的明确边界。
- [x] 5.2 更新本变更任务状态，执行 `openspec validate "harden-artifact-runtime-closure" --strict`，并记录真实验收结果、未运行项与提交前剩余风险。
