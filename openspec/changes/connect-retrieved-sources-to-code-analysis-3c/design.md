## Context

master 的 `CodeInterpreterTool` 从 `productFiles` 取得输入，Python 先下载到工作区再执行多步分析。本站已搬用其执行顺序、CIAgent 与沙箱，但输入事实由会话文件和 Artifact Ledger/Content Store 管理。`web_fetch` 的 `web_page/source` 与 DeepSearch 的 `research_source_package/output` 已在 Ledger，尚未接入 3A/3B 授权输入清单。

## Goals / Non-Goals

**Goals:**

- 用显式 Artifact ID 将这两种来源物化到当前会话工作区，使 3A/3B 可读取并保持现有输出交付。
- 让 Agent 能按 ID 读取网页正文片段，并在工具 observation 中只看到公开来源事实。
- 保留原始工具调用参数、来源 ID、分析过程和产物在现有 Ledger/Replay 中的关联。

**Non-Goals:**

- 不重做搜索主链、DeepSearch 来源包、沙箱权限模型或前端展示协议。
- 不把所有 source Artifact 自动开放为材料输入。

## Decisions

1. `code_execution` 和 `code_interpreter` 增加可选 `sourceArtifactIds` 数组。Java `MaterialFileAccessResolver` 检查 ID、会话、可见性、软删除、类型、大小和内容可读性，将原字节物化至 `inputs/artifacts/`；只把物化路径加入 `__authorizedInputPaths`。公开参数保留在既有 invocation 账本，Python 收到的仍是原有受控执行合同。沿用 master 的“先准备输入，再执行分析”顺序；不搬其 URL/OSS 下载方式。
2. 复用材料入口已有 Artifact 物化、64 MiB 总预算和 20 文件上限。`sourceArtifactIds` 只接受 `web_page/source/web_fetch` 与 `research_source_package/output/deep_search`，其他 Artifact 仍走现有材料规则。失败时拒绝本次工具调用，不启动分析。
3. `artifact_read` 只对同会话的受支持网页 source 增加准入；继续使用其 2 MiB 文本限制和 Java 私有 locator 注入。`web_fetch` 的 observation 与 structured 只保留 ID、最终 URL、标题和摘要等公开信息；存储描述仅留在内部 Artifact descriptor。
4. DeepSearch 已返回并登记来源包 ID，但旧 observation 未呈现给模型；在有界终态 observation 中加入 ID 和代码分析提示。来源 ID 留在后续工具调用参数，产物仍由现有 Content Store、Artifact Ledger、Runtime Event/Replay 交付。无需新增表或前端专属投影。

## Risks / Trade-offs

- [远端沙箱必须取得已物化输入] → 沿用 3A/3B 现有同步和授权路径，并做真实本地及可用的 E2B 验证。
- [来源在调用前删除或内容失效] → 每次准备时重新检查 Ledger 和 Content Store，失败时返回材料访问错误。
- [来源文件和上传文件合计过大] → 沿用材料入口大小、数量限制；在运行前拒绝。

## Migration Plan

无数据库迁移或新配置。部署 Java/Python 更新后，新参数立即可用；回滚时未使用该参数的旧调用不受影响。

## Open Questions

无阻塞决策。4A/4B 的检索来源种类扩展另行立项。
