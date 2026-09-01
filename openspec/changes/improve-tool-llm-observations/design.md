# 工具层 LLM Observation 质量设计

## 1. 核心判断
当前主链路的消费方式是合理的：ReAct 优先把 `llmObservation` 写入 TOOL message。问题不是“模型没去看 structuredOutput”，而是工具层把有用信息放错了通道。

因此本次设计不改变主链路消费规则，而是修正工具侧的输出责任：

```text
工具执行结果
  -> toolResult：展示/调试文本
  -> llmObservation：LLM 下一步推理可直接消费的有效事实
  -> structuredOutput：系统层结构化数据
  -> artifactRefs：运行时产物引用

ReAct
  -> 只需要继续优先消费 llmObservation
```

## 2. Observation 质量协议
### 2.1 最低要求
每个成功 observation 必须包含：

- 本次工具做了什么
- 对下一步决策有用的真实结果
- 结果是否被截断
- 如果被截断，下一步应该如何继续读取、搜索或缩小范围

每个失败 observation 必须包含：

- 失败原因
- 当前输入中最可能有问题的部分
- 可执行的恢复建议
- 如果存在替代工具，应明确建议

### 2.2 禁止模式
以下 observation 视为不合格：

```text
已读取文件 xxx。
已列出目录 xxx。
已找到 3 条结果。
工具执行完成。
脚本执行成功。
```

这些句子可以作为开头，但不能作为全部内容。

### 2.3 推荐格式
文本类工具：

```text
已读取文件：path/to/file.md
展示内容：第 1-80 行，共 240 行，已截断

1 | ...
2 | ...

后续建议：如需完整内容，请按更小范围继续读取。
```

搜索类工具：

```text
搜索关键词：xxx
命中 12 条，展示前 10 条：

1. path/a.md:15 - ...
2. path/b.md:42 - ...

后续建议：优先读取 path/a.md 或缩小关键词。
```

目录类工具：

```text
已列出目录：skills/example
展示 20 项，共 53 项，已截断：

[D] references
[F] SKILL.md
[F] scripts/run.py

后续建议：读取 SKILL.md 或继续列出 references。
```

脚本类工具：

```text
脚本执行成功：skill=xxx, script=yyy
退出码：0，耗时：123ms

stdout 摘要：
...

产物引用：
- artifact://...
```

## 3. Java Skill 工具设计
### 3.1 `skill_tool`
`skill_tool` 负责帮助模型选择和理解 skill。它的 observation 应包含：

- skill 名称、描述、适用场景
- 可用脚本列表
- 关键输入参数提示
- `SKILL.md` 的核心内容或内容预览
- 可读取的 references/assets 列表

空参列出 skill 时，observation 应展示可用 skill 清单，而不是只说“已发现 N 个 skill”。

### 3.2 `skill_read_tool`
读取 skill 包内文件后，observation 必须包含文件内容预览。建议包含：

- skill 名称
- 相对路径
- 行数信息
- 带行号的内容片段
- 截断提示

真实内容继续保留在 `structuredOutput.content` 中，但 `llmObservation` 不能只引用这个字段。

### 3.3 `skill_list_directory_tool`
observation 应包含目录项列表，包括：

- 文件/目录类型
- 相对路径
- 大小或补充信息
- 截断提示

### 3.4 `skill_glob_tool`
observation 应包含匹配路径列表，包括：

- glob pattern
- 匹配总数
- 展示的路径
- 没有匹配时的下一步建议

### 3.5 `skill_grep_tool`
observation 应包含命中片段，包括：

- 查询词或正则
- 命中总数
- `path:line - snippet`
- 截断提示

### 3.6 `skill_script_runner_tool`
脚本执行 observation 应包含：

- skill/script/action 标识
- 退出码、耗时、成功或失败
- stdout 摘要
- stderr 摘要
- artifact refs
- 结构化 stdout 解析结果摘要

如果脚本产物已经暂存在本地文件下，observation 至少要暴露 artifact ref 或文件引用摘要，让模型知道“有产物产生、产物是什么、后续如何引用”。

## 4. Python 工具设计
### 4.1 `file_read`
`llm_observation` 应包含读取到的内容预览，而不是只说读取成功。建议展示：

- 文件路径
- 字符数/行数
- 内容预览
- 截断提示

### 4.2 `directory_list`
`llm_observation` 应包含目录树或目录项列表。对于大目录要截断并说明总数。

### 4.3 `file_search`
`llm_observation` 应包含命中路径、行号、片段。不能只返回命中数量。

### 4.4 `artifact_read`
`llm_observation` 应包含 artifact 内容预览、类型、路径或引用信息。artifact 不应只存在于 `structured` 字段里。

### 4.5 `web_search` / `web_fetch`
搜索和抓取工具不应把全部网页内容塞入 observation，但至少要提供：

- 标题
- URL
- 摘要
- 命中条目
- 可信度或来源提示

### 4.6 `skill_script_runner`
Python runner 是正式运行时工具。它应把脚本执行摘要组织好后返回给 Java，而不是只把原始数据丢给 Java 适配层。

## 5. 截断策略
为避免 observation 过大，本次采用局部、简单、可读的截断策略，不引入大型框架。

建议默认限制：

- 文件内容预览：最多 80 行或 8000 字符
- 目录列表：最多 80 项
- 搜索命中：最多 30 条
- stdout/stderr：各最多 4000 字符
- artifact 内容预览：最多 8000 字符

截断时必须写清楚：

- 展示范围
- 原始总量
- 后续可怎么继续查

## 6. 与现有协议的关系
### 6.1 不改 ReAct 主消费规则
ReAct 当前优先消费 `llmObservation`，这个设计保留。原因是：

- master 项目也是以 observation 作为模型可见主通道
- 让模型直接看结构化 JSON 容易膨胀和噪声化
- 工具层更适合做领域化摘要

### 6.2 不改 Ledger / Artifact 大架构
本次只保证工具 observation 中暴露必要结果和产物引用。artifact 的运行时注册、最终交付、ledger 事实重构留到后续 ledger/artifact 板块处理。

### 6.3 不把 structuredOutput 全局拼入 observation
全局拼接会造成所有工具输出风格混乱，也会让 runner 再次承担工具语义责任。本次坚持由工具自己组织 observation。

## 7. 测试设计
### 7.1 Java 单元测试
新增或调整测试，断言 observation 包含真实结果：

- `SkillReadToolTest`：包含文件内容片段
- `SkillListDirectoryToolTest`：包含目录项名称
- `SkillGlobToolTest`：包含匹配路径
- `SkillGrepToolTest`：包含命中文本和行号
- `SkillScriptRunnerToolTest`：包含 stdout 摘要和 artifact refs

### 7.2 Python 单元测试
调整工具测试，断言：

- `file_read` observation 包含内容预览
- `directory_list` observation 包含目录项
- `file_search` observation 包含命中片段
- `artifact_read` observation 包含 artifact 内容预览
- `skill_script_runner` observation 包含脚本输出摘要和产物引用

### 7.3 Live 回归测试
`ReActSkillLiveTest` 应验证：

- master-style skill 工具链路不会再次因为重复读取走到 `max_step_reached`
- 日志中 TOOL message 能看到实际 skill 内容或命中结果
- `skill_execute_tool` 仍不应出现在默认路径中

`ReActPythonToolFlowLiveTest` 应验证：

- Python 工具返回后，模型能基于文件内容、搜索结果或目录结构继续推理
- 不再因为 observation 空泛而重复调用同一工具

## 8. 风险与控制
### 8.1 Observation 过长
风险：把太多内容塞入 observation，导致上下文膨胀。

控制：所有内容型 observation 必须有上限和截断提示。

### 8.2 工具输出风格不一致
风险：每个工具手写 observation 后风格混乱。

控制：使用统一推荐格式，但不引入重型框架。必要时只加小型私有 helper。

### 8.3 又把语义挪回 runner
风险：为了省事，在 `DefaultToolRunner` 或 `PythonToolAdapter` 中统一拼 structuredOutput。

控制：runner/adapter 只做兜底，不做主路径语义生成。

## 9. 完成标准
- 核心工具的 `llmObservation` 均包含真实可用信息
- 工具成功、失败、无结果场景都有明确 observation
- Java 和 Python 测试覆盖 observation 内容质量
- ReAct skill live 测试不再因空泛 observation 重复读取到最大步数
- 没有引入 ledger/artifact/ReAct 大范围重构
