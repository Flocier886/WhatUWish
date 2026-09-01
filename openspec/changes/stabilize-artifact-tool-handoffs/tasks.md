## 1. 当前任务研究材料发现

- [x] 1.1 在 Java Domain 中实现当前 Run DeepSearch 研究材料候选解析，仅从 `ArtifactRuntimeRegistry` 的可交付输出中筛选 `deep_search_tool` / `research_source_package` Artifact ID。
- [x] 1.2 为候选解析增加定向测试，覆盖合格候选、非 DeepSearch 产物、非研究材料、不可见或非 output 产物及空候选。

## 2. Report 受控自动输入

- [x] 2.1 将 `ReportStartRequest` 调整为允许缺省 `inputArtifactIds`，保留显式输入的数量与唯一性校验。
- [x] 2.2 在 `ReportTool` 中实现显式优先、自动兜底的输入物化，并继续复用 `ReportInputArtifactResolver` 进行最终授权与 Python 私有请求组装。
- [x] 2.3 更新 Report 工具 schema 与描述，使自然报告调用无需手工传递 Artifact ID；调整 DeepSearch 完成 observation 为业务级交接语义。

## 3. 回归与交接

- [x] 3.1 增加或更新 Java 定向测试，覆盖显式优先、自动研究材料输入、空候选失败、跨 Run 排除、实际输入记录与 locator 不外泄。
- [x] 3.2 在不下载依赖的前提下运行可用的离线 Java 定向验证、OpenSpec 严格校验和 `git diff --check`，记录结果。
- [x] 3.3 更新 Rich Tool 交接文档：记录已验证的自动 Report handoff、用户待做的自然 Runtime 验收，以及范围外的普通 Python Tool 边界治理。
- [ ] 3.4 由用户通过正常服务启动方式验收“调研后交付正式报告”的自然任务，确认 Report 未要求模型转抄 Artifact ID 或调用 `artifact_read`。
