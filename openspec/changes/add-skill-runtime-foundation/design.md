# Skill Runtime 基础板块设计

## 1. 设计目标
本次设计的目标不是临时补一个“技能层”，而是建立一套能够长期承载复合能力的 `skill runtime foundation`。

它需要同时满足：

- 架构上不割裂
- 主链路中定位清晰
- 能复用现有 tool 能力
- 能接入 ledger / memory / artifact / replay
- 后续可以自然扩展到脚本型 skill 与业务 skill

## 2. 核心定位
在本项目中，建议将 skill 定义为：

> 一种被注册、可发现、可读取、可执行、可落账、可回放的复合能力单元。

这意味着：

- tool 是原子能力
- skill 是复合能力
- skill 不脱离 tool 体系，而是通过 tool facade 进入主链路

## 3. 总体结构

```text
User Request
  -> ReAct / Workflow
     -> ToolCollection
        -> atomic tools
        -> skill_tool
        -> skill_execute_tool
        -> script_runner_tool (后续扩展)
     -> SkillExecutor
        -> SkillRegistry
        -> SkillDefinition
        -> SkillExecutionContext
        -> ToolCollection (scoped)
        -> Ledger / Memory / Artifact / Replay hooks
```

本次只要求把这套结构的基础骨架建立起来，不强制第一版就做满脚本运行时。

## 4. Skill 与 Tool 的关系

### 4.1 Tool 的职责
Tool 是原子动作，负责：

- 列目录
- 搜索文件
- 读取文件
- 写入文件
- 保存产物
- 回读产物

### 4.2 Skill 的职责
Skill 是围绕任务目标组织的一段复合能力，负责：

- 定义能力边界
- 限定使用场景
- 描述输入输出结构
- 组织内部工具
- 输出最终结果和可选产物

### 4.3 Skill 通过 Tool 进入主链路
本次不建议把每个 skill 都硬编码为一个独立 Java Tool 类。  
更优雅的方式是：

- skill 作为注册能力存在
- 通过统一的 skill 工具进行读取与执行

建议提供两类核心入口：

1. `skill_tool`
2. `skill_execute_tool`

## 5. Skill 目录结构设计
建议第一版就统一 skill 目录组织方式：

```text
runtime/skills/<skill-name>/
  SKILL.md
  skill.yaml
  prompts/
    system.md
    summary.md
  scripts/
  references/
```

### 5.1 SKILL.md
面向人和 LLM 的技能说明文件，包含：

- 技能名称
- 适用场景
- 使用方式
- 注意事项
- 相关脚本与参考资料说明

### 5.2 skill.yaml
面向程序解析的结构化元数据文件，建议包含：

- `skillId`
- `name`
- `title`
- `description`
- `scenario`
- `version`
- `tags`
- `toolRequirements`
- `inputSchema`
- `outputSchema`
- `scripts`
- `constraints`

### 5.3 prompts/
存放 skill 相关 prompt 模板，避免全部塞入一个 markdown。

### 5.4 scripts/
预留给后续脚本型 skill 使用，本次不强制实现完整脚本运行时，但从第一版就保留结构。

### 5.5 references/
存放 skill 依赖的静态资料、示例和补充文档。

## 6. 领域模型设计

### 6.1 SkillDefinition
表示 skill 的定义对象。

建议字段：

- `skillId`
- `name`
- `title`
- `description`
- `scenario`
- `version`
- `basePath`
- `content`
- `promptTemplates`
- `toolRequirements`
- `inputSchema`
- `outputSchema`
- `scripts`
- `tags`
- `constraints`

职责：

- 统一承载 skill 的静态定义
- 对外暴露脚本摘要和使用信息

### 6.2 SkillScriptDefinition
用于定义某个 skill 下注册的脚本。

建议字段：

- `scriptName`
- `relativePath`
- `runtime`
- `description`
- `timeoutSeconds`

### 6.3 SkillExecutionContext
表示一次 skill 执行的运行时上下文。

建议字段：

- `skillExecutionId`
- `skillId`
- `skillName`
- `sessionId`
- `runId`
- `requestId`
- `traceId`
- `parentToolCallId`
- `input`
- `usedTools`
- `intermediateResults`
- `generatedArtifacts`
- `state`

职责：

- 承载 skill 执行期间的上下文与过程数据
- 为 ledger / replay / memory 提供结构化素材

### 6.4 SkillExecutionResult
表示 skill 最终执行结果。

建议字段：

- `success`
- `finalAnswer`
- `summary`
- `structuredOutput`
- `artifactRefs`
- `usedTools`
- `status`
- `errorCode`
- `errorMessage`

设计原则：

- 每次 skill execution 都有 result
- 只有部分 skill execution 会有 artifact

## 7. Skill Registry 设计

### 7.1 核心职责
建立统一的 skill 注册中心，负责：

- 扫描 skill 根目录
- 解析 skill 定义
- 缓存 skill
- 校验重名
- 校验路径边界
- 按 skill 名或脚本名查询

### 7.2 建议接口

```text
SkillRegistry
- refresh()
- listSkills()
- findSkill(skillName)
- getRequiredSkill(skillName)
- getRequiredScript(skillName, scriptName)
- assertPathAllowed(path)
- buildSkillDescription()
```

### 7.3 路径安全
Skill 路径必须经过统一校验，避免：

- 路径逃逸
- 任意目录访问
- 非注册 skill 目录被读取或执行

因此应引入：

- `SkillPathGuard`

## 8. Skill 读取与执行工具设计

### 8.1 skill_tool
职责：

- 读取某个 skill 的基础信息
- 返回 skill 描述、内容、脚本摘要、目录位置等

输入建议：

- `skill_name`

输出建议：

- 技能说明
- 可用脚本摘要
- skill 目录位置

它的定位是“能力发现与说明入口”。

### 8.2 skill_execute_tool
职责：

- 真正执行一个 skill
- 将 skill 作为高阶能力入口纳入 Agent 主链路

输入建议：

- `skill_name`
- `arguments`
- `execution_mode`（可后续扩展）

输出建议：

- skill 最终结果
- 结构化输出
- 产物引用
- skill 执行摘要

### 8.3 script_runner_tool
本次先在设计层保留，不要求第一版完全落地。

它的职责是：

- 执行已注册 skill 下的脚本定义
- 支持 python / node / shell / powershell 等 runtime
- 收集脚本生成产物

这部分属于后续路线 B 的扩展入口。

## 9. Skill 执行模型设计

### 9.1 第一阶段执行策略
skill 第一版建议优先采用“内部复用现有原子工具”的方式执行。

即：

- `skill_execute_tool`
  - 解析 skill 定义
  - 创建 `SkillExecutionContext`
  - 按 skill 限定允许使用的工具集合
  - 在受控范围内执行 skill 任务
  - 汇总为 `SkillExecutionResult`

### 9.2 为什么不一开始强制进入完整脚本阶段
因为当前项目更成熟的是：

- Java 主链路
- ledger / memory
- Python workspace tools

第一版先把 skill 作为高阶能力骨架搭好，会比直接上脚本平台更自然。  
但结构上必须预留脚本 skill 的正式落点，避免后续返工。

## 10. Skill 与 Ledger 的连接
Skill 不应绕开 ledger。

建议从第一版开始，就把 skill execution 视为一种特殊的高阶 tool invocation，并保留 skill 语义投影。

### 10.1 最低要求
至少保留：

- skill started
- skill completed
- skill failed
- skill used tools
- skill generated artifacts

### 10.2 挂接方式
第一阶段可以通过现有 tool ledger 承接 skill 调用事实，同时在：

- `ToolExecutionResult.attributes`
- 或 skill 专属结构化字段

中增加：

- `skillName`
- `skillExecutionId`
- `skillResultSummary`

这样后续扩展 skill ledger 时不需要推翻已有设计。

## 11. Skill 与 Memory 的连接
Memory 不建议由 skill 直接写入，而建议采用统一提取思路。

即：

```text
skill result
  -> tool output / artifact / ledger
  -> memory extractor
```

这样做的好处：

- 边界统一
- 记忆来源清晰
- 避免 skill 私自污染上下文

### 11.1 需要预留的来源标识
Memory 后续应能识别：

- 某条记忆来自 skill execution
- 来自 skill 的最终结论还是中间产物
- 对应的 skill 名称和 executionId

## 12. Skill Artifact 设计
本次设计必须明确：

- 所有 skill execution 都有 result
- 只有部分 skill execution 会有 artifact

### 12.1 Skill Result
始终存在，包含：

- 最终回答
- 摘要
- 结构化输出
- 使用过的工具

### 12.2 Skill Artifact
可选存在，常见于：

- 报告
- markdown
- html
- ppt
- json
- 图片
- 脚本生成文件

因此 `artifactRefs` 应设计为可空集合，而不是必填项。

## 13. 配置设计
建议增加 Skill Runtime 配置对象，例如：

- `enabled`
- `directories`
- `reactEnabled`
- `workflowEnabled`
- `maxReadChars`
- `maxListEntries`
- `maxSearchMatches`
- `defaultScriptTimeoutSeconds`

第一版即使暂不全部用到，也应该把 Skill Runtime Options 这个配置实体立起来。

## 14. 测试设计
至少覆盖以下测试：

### 14.1 Registry 测试
- skill 目录扫描
- skill 去重
- 缺失文件处理
- 路径边界校验

### 14.2 Parser 测试
- `SKILL.md`
- `skill.yaml`
- 脚本定义解析

### 14.3 Tool 测试
- `skill_tool`
- `skill_execute_tool`

### 14.4 主链路接入测试
- ReAct 是否能注入 skill 工具
- skill 执行结果是否能进入工具记录

### 14.5 Artifact / Ledger 预留测试
- skill result 是否保留 artifactRefs
- skill 执行是否带出可供 ledger / memory 识别的属性

## 15. 当前阶段刻意不做的复杂点
- 不实现完整脚本沙箱
- 不实现多 skill 自动规划器
- 不实现 skill 管理后台
- 不实现 skill marketplace
- 不实现跨 skill 依赖编排

这些能力都应建立在本次基础骨架之上演进。

## 16. 设计结论
本次 skill 变更的正确落地方向，不是补一层 prompt 宏，也不是直接冲到完整脚本平台，而是先把 skill 作为：

- 被注册的能力单元
- 被 tool facade 暴露的高阶能力
- 被 runtime 执行的复合能力
- 被 ledger / memory / artifact 统一消费的系统能力

这样做既保持了架构上的优雅，也为后续进入脚本型 skill 与业务 skill 阶段保留了足够清晰的演进路径。
