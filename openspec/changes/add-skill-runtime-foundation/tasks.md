# 搭建 Skill Runtime 基础板块任务拆解

## 进度
- [x] 1. 建立 skill 基础目录、配置与定义模型
- [x] 2. 建立 skill 注册、解析与路径安全能力
- [x] 3. 建立 skill 作为高阶 tool 的主链路接入口
- [x] 4. 建立 skill 执行上下文、结果与账本预留结构
- [x] 5. 补充测试与示例 skill

## 1. 建立 skill 基础目录、配置与定义模型
- [x] 新增 `runtime/skills` 作为默认 skill 根目录
- [x] 设计并创建 skill 目录约定结构
- [x] 新增 `SkillDefinition`
- [x] 新增 `SkillScriptDefinition`
- [x] 新增 `SkillRuntimeOptions`
- [x] 设计 skill 元数据文件格式，例如 `skill.yaml`
- [x] 设计 `SKILL.md` 的最小规范

## 2. 建立 skill 注册、解析与路径安全能力
- [x] 新增 `SkillRegistry` 接口
- [x] 新增 `DefaultSkillRegistry`
- [x] 新增 `SkillParser` / `SkillMarkdownParser` / `SkillYamlParser`
- [x] 新增 `SkillPathGuard`
- [x] 支持扫描 skill 根目录并加载已注册 skill
- [x] 支持 skill 重名检测
- [x] 支持 skill 脚本定义解析与查询预留
- [x] 支持 skill 路径边界校验

## 3. 建立 skill 作为高阶 tool 的主链路接入口
- [x] 新增 `skill_tool`
- [x] 新增 `skill_execute_tool`
- [x] 设计 skill 工具参数 schema
- [x] 让 ReAct 可按配置决定是否注入 skill 工具
- [ ] 让 workflow 或其他主入口可按配置决定是否注入 skill 工具
- [x] 确保 skill 工具与现有 atomic tools 共存，不破坏现有工具体系

## 4. 建立 skill 执行上下文、结果与账本预留结构
- [x] 新增 `SkillExecutionContext`
- [x] 新增 `SkillExecutionResult`
- [x] 新增 `SkillExecutor`
- [x] skill 第一版内部复用现有工具集合执行
- [x] 在 skill 执行结果中保留 `usedTools`
- [x] 在 skill 执行结果中保留可选 `artifactRefs`
- [x] 为 ledger 预留 `skillName / skillExecutionId / skillResultSummary` 等属性
- [x] 为 memory 预留 skill 来源标识

## 5. 补充测试与示例 skill
- [x] 新增 skill registry 测试
- [x] 新增 skill parser / 读取能力测试
- [x] 新增 `skill_tool` 测试
- [x] 新增 `skill_execute_tool` 测试
- [x] 新增 ReAct skill 注入相关测试
- [x] 新增至少一个示例 skill 目录
- [x] 用示例 skill 验证主链路能够正确读取和执行 skill
- [x] 用真实迁入的 `github-deep-research` 社区包验证发现、读取、检索与脚本注册兼容性
- [x] 完成自然语言触发社区 skill、真实脚本执行、Ledger、Live SSE 与 History Replay 验收

## 完成标准
- [x] skill 具备基础目录结构与统一定义模型
- [x] skill 具备统一注册、解析、缓存与路径安全能力
- [x] skill 能作为高阶 tool 接入主链路
- [x] skill 执行具备上下文、结果和 artifact 可选输出模型
- [x] ledger / memory / replay 后续扩展所需挂接点已预留
- [x] 至少一个示例 skill 能被成功读取与执行

## 备注
- workflow 侧的 skill 注入开关在本次先保留配置位与运行时模型，优先把 ReAct 主链路接完整。
- 脚本型 skill runtime 仍为后续演进方向，本次先不强行落完整沙箱执行平台。
