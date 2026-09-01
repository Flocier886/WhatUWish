# DeepSearch Rich Tool 验收指南

## 前置条件

1. Python 工具服务可启动，且已配置 `RESEARCH_LLM_MODEL`、`RESEARCH_LLM_BASE_URL`、`RESEARCH_LLM_API_KEY`。
2. 搜索 provider 已配置可用密钥，例如 Tavily 的 `TAVILY_API_KEY`。
3. Java Agent Runtime 指向该 Python 工具服务。

`research-runtime` 保持普通研究节点的通用模型配置，并在正式配置中提供仅给 Writer 使用的独立子段。Writer 的时限和重试不会拖慢 Planner、选源或覆盖审查：

```yaml
research-runtime:
  timeout-seconds: 60
  max-retries: 1
  writer:
    timeout-seconds: 120
    max-retries: 2
    max-output-tokens: 3200
    primary-input-chars: 36000
    retry-input-chars: 16000
```

本机密钥只写入 `config/application.local.yaml`，不得提交或复制到日志。

## 离线回归

在仓库根目录执行：

```powershell
python -m pytest ai-agent-station-study-tools-python/app/tests/test_deep_search.py ai-agent-station-study-tools-python/app/tests/test_evidence_collection.py
```

预期：覆盖多轮补搜、重复查询拒绝、quote 校验、冲突/预算停止、最终研究 artifact 和敏感信息不泄漏。

随后运行 Java 定向测试：

```powershell
mvn -pl ai-agent-station-study-app -am -Dtest=ToolRunnerTest test
```

预期：`deep_search_tool` 通过专属 Java Rich Tool 对接映射为 `ToolExecutionResult`，保留受控 observation、最终结果、artifact 引用和 ledger facts；普通 Python Tool Adapter 不包含 DeepSearch 特殊分支。

## 真实运行验收

建议问题：

```text
请调研“ReAct Agent 中 tool observation 应该包含哪些信息”。
要求比较官方 Agent 文档、主流框架实践与工程安全边界；对每条结论给出来源；资料不足或相互矛盾时明确说明。
```

检查：

1. 工具名为 `deep_search_tool`，而不是旧 `research_gather_tool`。
2. Agent 能收到包含最终研究结论、来源摘要、限制和 artifact 引用的 observation。
3. 若第一轮存在明确缺口，运行 trace 显示非重复的后续查询。
4. Writer 即使模型综合写作降级，也有可引用的 `research_evidence_package` artifact，其中含来源 URL、已验证证据、覆盖和限制。
5. `terminal_completed` 或 `terminal_partial` 结果会让主 Agent 终结当前研究范围；同一 Run 中相同范围不得重复调用 DeepSearch。
6. observation、structured result 和 artifact 元数据不出现网页全文、prompt、原始模型响应、token 或密钥。

## 本期边界确认

- 不要求生成 HTML、PPT 或面向管理层排版的正式交付报告。
- 不要求新增 DeepSearch 专属数据库表或 Python LLM 业务 Ledger。
- 不以真实模型一次运行成功替代离线约束、Java 工具接入和安全回归。

## 当前验收状态

截至 2026-07-29，专属 Java Replay 与前端类型/呈现代码已撤回，不作为本期验收项。离线 Python 与 Java 通用工具接入回归需要持续执行；真实 Tavily 与 Research LLM 验收仍待使用现有部署凭证人工执行，它用于评估来源质量、补搜策略和最终研究质量，不能替代离线协议与安全边界测试。
