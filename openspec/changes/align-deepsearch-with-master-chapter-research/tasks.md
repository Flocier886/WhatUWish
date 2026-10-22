## 1. 迁移基线与 master 对照

- [x] 1.1 逐段核对新版 master 的 `tool/deepsearch.py`、`search_component/query_process.py`、`search_component/chapter.py`、搜索组件和 `prompt/deepsearch.yaml`，记录可直接搬运的类、函数、Prompt、配置和调用顺序，以及必须适配本项目边界的差异。
- [x] 1.2 审计本项目 `DeepSearchService`、models、prompts、settings、LLM client、presentation、Rich SSE 路由、Java DeepSearch Tool/Replay、前端 DeepSearch renderer 和 Artifact registration，确认章节信息、来源关系和失败事实的现有承载位置。
- [x] 1.3 固定迁移前 Python DeepSearch、Java Rich Tool/Replay、前端 presentation 的定向回归基线，并增加一个可观察 Writer 输入的测试替身，记录当前全局原始材料输入行为。

## 2. Python master-style 章节核心

- [x] 2.1 将 master 的章节状态模型和章节结构解析/规范化逻辑搬入本项目 DeepSearch，适配现有 `DeepSearchStartRequest`、研究深度预算、取消令牌和 Pydantic 运行时模型。
- [x] 2.2 搬运 master 的章节规划 Prompt、查询规范化、空/非法规划回退和章节/query 数量边界；保留完整 Prompt 原文，只替换本项目必要的配置或调用参数。
- [x] 2.3 将本项目搜索与安全抓取接入章节状态：每个章节维护自己的 query、候选来源、抓取结果和状态；章节内部复用 master 的多 query 并发、URL/文档去重和稳定来源关联。
- [x] 2.4 实现 master-style 章节并发调度和有界执行，确保章节间状态隔离、并发上限、总超时、取消和研究深度预算都由本项目运行时统一控制。
- [x] 2.5 搬运章节摘要、章节反思补搜和摘要更新 Prompt/实现；仅在本章返回有效新 query 且仍有预算时补搜，并将新 query、来源和更新摘要继续绑定到本章。

## 3. 最终合并与减法收口

- [x] 3.1 将最终合并输入改为按顺序排列的章节摘要、关键事实、来源引用关系和受控限制，验证最终 Writer/合并器不再接收所有原始抓取正文的全局拼接。
- [x] 3.2 按 master 的真实实现确定最终合并采用确定性章节拼接还是必要的 master 合并 Prompt；不额外新增 master 没有的 Writer 层，并保留最终 Markdown Artifact 交付格式。
- [x] 3.3 审计并删除或合并旧单主链中与章节流程重复的全局材料拼接、无效对象、重复 Prompt 和过时方法；全仓确认不影响历史 Replay、Report/Image 共用能力、Artifact 和安全校验。
- [x] 3.4 完善章节成功、章节失败、摘要失败、最终合并失败、无来源和取消的状态映射，确保成功章节和已抓取来源不会因单个分支失败被清空，并保持既有 terminal/partial/failed 语义。

## 4. Rich Runtime、Artifact 与展示适配

- [x] 4.1 设计并实现章节过程到现有 DeepSearch Rich Event 的最小映射；只有确认章节进度具有产品价值时才增加版本化 presentation kind，禁止公开原始正文、Prompt、模型载荷或内部 locator。
- [x] 4.2 更新 Python 事件、Artifact descriptor、Result 和 observation 所需的章节/来源摘要字段，保证来源 ID、公共 URL、章节关系和限制可追溯，且 Artifact Storage 仍按现有 scope 和登记规则工作。
- [x] 4.3 适配 Java DeepSearch Runtime Fact、Presentation Mapper、Replay Projector 和前端 renderer；Live 与 History Replay 复用同一后端 presentation，旧事件 kind 继续可回放。
- [x] 4.4 审计并补齐跨边界敏感字段拒绝测试，确认章节正文、完整材料、Prompt、原始模型响应、凭证、路径、storageKey/storageRef 和 storageType 不进入公开 Runtime DTO 或前端状态。

## 5. 回归与真实验收

- [x] 5.1 编写 Python 定向测试：章节规划与回退、章节/query 并发、章节状态隔离、文档去重、章节摘要输入、反思补搜、Writer 实际输入、来源追溯和章节失败隔离。
- [x] 5.2 编写 Python 定向测试：最终合并失败降级、Writer 失败来源材料交付、无来源失败、取消、预算上限和旧请求/配置兼容；运行 Python DeepSearch 相关全量测试。
- [x] 5.3 运行 Java DeepSearch Tool、Runtime Fact、Replay 和前端 presentation 定向回归，确认新章节事实和历史旧事实都能安全消费；不下载依赖、不执行 Maven install。
- [x] 5.4 使用短小真实公开研究任务验证章节规划、章节并发、章节级摘要、最终交付、Artifact、Live SSE、History Replay，以及一个章节失败和最终合并失败的受控降级路径。
- [x] 5.5 核对 Writer/合并阶段的真实输入日志或测试捕获结果，证明其主要接收章节整理结果而不是全部原始正文；记录来源可追溯性、最终报告质量、资源消耗和未验证边界。
- [x] 5.6 更新 DeepSearch 阶段交接文档，分开记录已验证完成事实、尚未完成及完成条件、范围外问题和已修复中间故障；用户审核前不提交、推送或归档。
