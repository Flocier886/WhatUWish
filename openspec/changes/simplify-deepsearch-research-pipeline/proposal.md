## Why

当前 DeepSearch 把查询规划、LLM 选源、正文 quote 映射、覆盖审查和多轮补查串成了多个模型阶段。一次 Ground 阶段失败会把已经成功搜索和抓取的公开材料降为零 evidence，最终产生空交付或不必要的失败；同时 `app/research/`、`app/deepsearch/nodes/` 与 `app/deepsearch/` 的职责被切得过碎，审核和维护成本过高。

DeepSearch 已有的搜索、受控抓取、Artifact、Rich SSE、Java Ledger 和 Replay 闭环应继续保留，但研究内部需要回到可控的单主链，保证已抓取材料不会因中间模型步骤不可用而丢失。

## What Changes

- 将 DeepSearch 改为“master 两步查询拆分 -> 并发搜索 -> 确定性来源排序 -> 有界安全抓取 -> master reasoning 有限补查 -> master answer 一次研究摘要”的主链。
- `quick`、`standard`、`deep` 改为搜索和抓取预算档位，不再表示多轮 LLM 研究循环。
- 移除 Planner、LLM 选源、Ground quote 映射、Coverage 审查、Gap 驱动补查及其仅服务于这些阶段的模型、Prompt、Schema、Node 与测试。
- 保留并复用现有 Search Provider、Safe Web Fetch、Artifact 存储、DeepSearch Rich SSE 外壳及 Java 侧 Ledger/Live/Replay 集成。
- 增加一次轻量的来源综合写作；综合模型不可用时，仍以确定性来源材料包生成 Markdown Artifact，并以 `terminal_partial` 表达限制，不能把已有抓取结果清空。
- 收口 Python 目录：删除 `app/research/` 和 `app/deepsearch/nodes/`，将 DeepSearch 专属模型、设置、综合客户端和主流程归入 `app/deepsearch/`；将真正跨 Rich Tool 使用的 Pydantic 基类和 HTTP 错误摘要迁入小型 `app/runtime/` 公共模块。
- 保持已有 Python -> Java SSE/result 版本与历史 DeepSearch Presentation 兼容；新运行仅投影搜索、抓取、Artifact、完成等必要阶段，历史 Run 仍可回放旧选源和证据阶段。

## Capabilities

### New Capabilities

- `simplified-deepsearch-delivery`: 以可交付来源材料为中心的 DeepSearch 主链、降级语义与受控阶段投影。
- `deepsearch-python-boundary`: DeepSearch Python 目录和共享运行时边界的收口规则。

### Modified Capabilities

- 无。

## Impact

- 主要影响 `ai-agent-station-study-tools-python/app/deepsearch/`、`app/research/`、`app/runtime/`、`app/tools/content_fetcher.py`、Python 配置和对应测试。
- Java DeepSearch SSE Client、Runtime Fact、Ledger、Live SSE 和 Replay 不改变协议外壳；仅保留旧展示类型的兼容分支，并按需要修正新主链的完成语义与展示文案。
- 前端不新增工具名判断或读取内部数据，只继续消费后端拥有的 `presentation.kind + schemaVersion`，并将新主链文案表述为来源材料而非已完成 quote 核验。
