## 1. 重构前保护与公共运行时迁移

- [x] 1.1 审计并记录 DeepSearch、Report、Image Generation 对 `app.research` 的全部生产导入，补齐不会依赖真实上游的回归基线。
- [x] 1.2 在 `app/runtime/` 建立跨 Rich Tool 使用的 Pydantic camelCase 基类与受控 HTTP 错误摘要，并将 Report、Image Generation 迁移到该公共边界。
- [x] 1.3 将 `ResearchContentFetcher` 更名为职责准确的通用内容抓取名称，更新生产引用和安全抓取/Reader 回退测试。

## 2. DeepSearch 单主链与配置收口

- [x] 2.1 在 `app/deepsearch/` 收口输入、候选来源、抓取结果、预算、事件、结果、Artifact 和设置模型，删除对旧 Research Plan/Brief/Selection/Evidence/Coverage 状态的依赖。
- [x] 2.2 实现 `deepsearch-runtime` 设置加载，更新默认配置与本地示例，并验证旧 `research-runtime` 本地配置在新段缺失时仍兼容生效。
- [x] 2.3 将 DeepSearch LLM 调用收口为一次来源综合 Writer 与一个 Prompt，直接迁入 master `answer_prompt` 并完成占位符适配；使用面向长文本综合的单次预算，保留超时、重试、受控错误分类和不泄漏上游正文/密钥的日志边界。
- [x] 2.4 在 `DeepSearchService` 实现确定性 queries、并发搜索、URL 去重、偏好域和域名多样性排序、有界安全抓取及深度预算档位；删除多轮 Planner/Coverage/Gap 控制。
- [x] 2.5 实现“Writer 成功摘要”与“Writer 不可用时来源材料包”两种 Artifact 交付，确保任何已抓取来源不会被中间模型失败清空，并按完成程度产生正确 terminal disposition、outcome、限制和 observation 输入。

## 3. Rich Runtime 兼容与目录清理

- [x] 3.1 将新主链 SSE 阶段收敛为搜索、抓取、Artifact、完成等必要事实，并更新 presentation/前端文案，使其准确表达来源材料而非未执行的 quote 核验。
- [x] 3.2 最小调整 Java DeepSearch observation 和完成投影，使新运行按来源/材料数量描述；保留 `source_selection` 和 `evidence_summary` mapper 分支以支持历史 Replay。
- [x] 3.3 迁移所有生产和测试导入后删除 `app/research/`、`app/deepsearch/nodes/`、旧 Planner/Selection/Ground/Coverage Prompt、Schema、Stage Runner 与相应过时测试，确认运行时不再残留旧路径。
- [x] 3.4 直接迁入 master `query_decompose_think_prompt`、`query_decompose_prompt`、`reasoning_prompt` 及其有限循环语义；以当前 `DeepSearchService`、安全抓取、Artifact 与 Rich SSE 完成适配，不恢复旧 Planner/Ground/Coverage/Gap 目录或对象体系。
- [x] 3.5 更新 DeepSearch 调用描述、预算语义、展示迭代字段和定向回归，验证复杂任务能产生互补初始查询、材料不足时最多按 quick/standard/deep 预算补查、模型阶段失败时保守降级而不丢弃已抓取来源。

## 4. 回归与真实验收

- [x] 4.1 编写并运行 Python 定向测试：深度预算、查询/来源确定性、并发搜索、抓取、Writer 成功、Writer 失败来源包、无来源失败、配置兼容、SSE sequence 和不泄漏安全边界。
- [ ] 4.2 运行 Python 全量测试以及前端 DeepSearch presentation 相关测试，修复因新文案或公共运行时迁移造成的回归。
- [ ] 4.3 在不下载依赖、不执行 Maven install 的前提下运行已有 Java 定向测试或由用户正常启动 Application 完成契约回归；验证旧阶段模拟 Replay 与新阶段投影都可消费。
- [ ] 4.4 使用真实 Runtime 请求执行一次公开研究交付验收，确认搜索、抓取、Artifact、Live、History Replay 和“综合失败仍交付来源材料”路径；在交接文档中分别记录已验证事实、未验证分支、范围外问题与已修复中间故障。
