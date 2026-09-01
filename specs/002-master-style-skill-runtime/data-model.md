# Data Model: Master 风格 Skill Runtime

## SkillPackage

**Purpose**: 表示一个可被发现、注册和暴露给 agent 的 skill 包。

**Fields**:

- `name`: skill 唯一名称，来自 `SKILL.md` front matter 或兼容来源。
- `description`: 面向 agent 选择阶段的简短描述。
- `basePath`: skill 包根目录。
- `manifestPath`: `SKILL.md` 路径。
- `enabled`: 是否可暴露给 agent。
- `sourceType`: 来源类型，本轮主要为 `local_directory`。
- `validationStatus`: `valid`、`invalid`、`disabled`。
- `validationMessages`: 注册和解析阶段产生的诊断信息。

**Relationships**:

- 一个 `SkillPackage` 拥有一个 `SkillManifestContent`。
- 一个 `SkillPackage` 可拥有多个 `RegisteredScript`。
- 一个 `SkillPackage` 可拥有多个 `SkillScopedResource`。

**Validation Rules**:

- `name` 在所有已启用 skill 中必须唯一。
- `basePath` 必须位于配置的 skill 根目录下。
- `SKILL.md` 必须存在且可读取。
- 缺少名称或描述的包不得作为可用 skill 暴露给 agent。

## SkillManifestContent

**Purpose**: 表示 `SKILL.md` 中给 agent 阅读和遵循的说明内容。

**Fields**:

- `name`: skill 名称。
- `description`: skill 描述。
- `frontMatter`: front matter 中的结构化键值。
- `markdownContent`: Markdown 正文。
- `summary`: 列表阶段使用的摘要。
- `contentLength`: 正文长度，用于读取限制和诊断。

**Relationships**:

- 属于一个 `SkillPackage`。

**Validation Rules**:

- `name` 和 `description` 必须非空。
- `markdownContent` 必须保留原始说明语义，不应被改写成只面向 Java 的内部配置。
- 列表阶段不得默认返回完整 `markdownContent`。

## RegisteredScript

**Purpose**: 表示某个 skill 包内允许 agent 调用的注册脚本。

**Fields**:

- `scriptName`: 脚本调用名称，在同一 skill 内唯一。
- `description`: 面向 agent 的脚本用途说明。
- `relativePath`: 相对 skill 根目录的脚本路径。
- `absolutePath`: 解析后的实际路径，仅供系统内部使用。
- `runtime`: 运行类型，如 `python`、`node`、`shell`、`powershell`、`bat`。
- `declarationSource`: `scripts_dir` 或 `scripts_yaml`。
- `enabled`: 是否允许调用。
- `metadata`: 参数提示、输出提示、标签等扩展信息。

**Relationships**:

- 属于一个 `SkillPackage`。
- 可产生多个 `ArtifactReference`。
- 每次调用产生一个 `ScriptExecutionResult`。

**Validation Rules**:

- `relativePath` 必须解析在 skill `basePath` 内。
- 不支持的 runtime 不得暴露为可执行脚本。
- 同一 skill 下脚本名冲突必须可诊断；显式声明优先于自动扫描。
- agent 执行脚本时只能引用 `scriptName`，不能提交任意 `scriptPath`。

## SkillScopedResource

**Purpose**: 表示 skill 包内可被 agent 按需读取、列举或搜索的文件资源。

**Fields**:

- `path`: 相对 skill 根目录的路径。
- `resourceType`: `manifest`、`reference`、`asset`、`script`、`tool`、`other`。
- `readable`: 是否允许文本读取。
- `searchable`: 是否允许内容搜索。
- `size`: 文件大小。
- `lastModified`: 最近修改时间。

**Relationships**:

- 属于一个 `SkillPackage`。
- 可被多个 `SkillToolInvocation` 引用。

**Validation Rules**:

- 所有访问必须先通过 skill path guard。
- 二进制资源默认不作为文本返回。
- 大文件必须支持限制读取或返回截断提示。

## SkillToolInvocation

**Purpose**: 记录 agent 对 skill 工具的一次调用，包括发现、读取、列目录、匹配、搜索或脚本执行。

**Fields**:

- `toolCallId`: 工具调用 ID。
- `toolName`: 工具名称。
- `skillName`: 目标 skill。
- `operation`: `list_skills`、`read_manifest`、`read_file`、`list_directory`、`glob`、`grep`、`run_script`。
- `inputSummary`: 参数摘要，避免记录敏感或过长输入。
- `status`: `success`、`failed`、`blocked`、`timeout`。
- `llmObservation`: 返回给模型的可读观察。
- `structuredOutput`: 返回给系统的结构化输出。
- `ledgerFacts`: 可沉淀事实。
- `artifactRefs`: 产物引用列表。

**Relationships**:

- 可关联一个 `SkillPackage`。
- 脚本类调用关联一个 `RegisteredScript` 和一个 `ScriptExecutionResult`。

**Validation Rules**:

- 每次失败必须包含可恢复诊断或明确拒绝原因。
- 文件路径类调用必须记录路径归属校验结果。

## ScriptExecutionResult

**Purpose**: 表示注册脚本执行后的标准化结果。

**Fields**:

- `requestId`: 脚本执行请求 ID。
- `skillName`: skill 名称。
- `scriptName`: 脚本名称。
- `runtime`: 实际运行类型。
- `success`: 是否成功。
- `status`: `success`、`failed`、`timeout`、`blocked`。
- `exitCode`: 进程退出码。
- `stdout`: 标准输出摘要或截断内容。
- `stderr`: 错误输出摘要或截断内容。
- `summary`: 面向 agent 的结果摘要。
- `durationMillis`: 执行耗时。
- `artifactRefs`: 产物引用。
- `failureType`: 失败类型，如 `unknown_script`、`invalid_arguments`、`path_denied`、`runtime_error`、`timeout`。

**Relationships**:

- 属于一个 `SkillToolInvocation`。
- 可产生多个 `ArtifactReference`。

**Validation Rules**:

- 成功和失败都必须有 `summary` 或等价的 `llmObservation`。
- 超时必须以 `timeout` 状态返回，而不是让主 agent 链路中断。
- 产物引用必须可追踪到本次脚本执行。

## ArtifactReference

**Purpose**: 表示脚本生成、更新或保存的可交付产物。

**Fields**:

- `artifactId`: 产物标识。
- `fileName`: 文件名。
- `path`: 本地或系统内部路径。
- `downloadUrl`: 可选下载地址。
- `contentType`: 内容类型。
- `size`: 文件大小。
- `producer`: 产物生成者，如 `skill_script_runner_tool`。
- `metadata`: 额外信息。

**Relationships**:

- 由一个 `ScriptExecutionResult` 产生。
- 可被后续 agent 工具读取或交付给用户。

**Validation Rules**:

- 产物必须与来源 skill、脚本和调用 ID 可关联。
- 不存在或不可访问的产物不得返回为成功引用。
