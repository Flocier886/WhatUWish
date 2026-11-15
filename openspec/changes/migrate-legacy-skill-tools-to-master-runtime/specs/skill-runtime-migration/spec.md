## ADDED Requirements

### Requirement: 统一 skill 发现与按需读取
运行时 MUST 通过 `skills_search` 搜索可用 skill，并通过 `skill_view` 按需读取完整主文档或包内文件；结果 MUST 包含可用文件、脚本执行指引和足够的错误恢复信息。

#### Scenario: 加载注册的 skill
- **WHEN** Agent 调用 `skill_view(name)`
- **THEN** 系统从当前 skill 文件读取主文档，并提供 `skills/<name>/` 路径及脚本指引

#### Scenario: 附件缺失或正文过长
- **WHEN** Agent 请求缺失附件或主文档超过单次输出预算
- **THEN** 系统返回可用文件或 `workspace_read` 续读指引，且不要求调用旧 skill 工具

### Requirement: 虚拟 skill 工作区
运行时 MUST 允许 `workspace_list/glob/grep/read/write/edit` 以 `skills/` 虚拟路径访问 skill 库，并保留会话工作区原有输入、产物及路径边界。

#### Scenario: 搜索并编辑附属文件
- **WHEN** Agent 在 `skills/<name>/` 下列目录、搜索、读取并编辑文本文件
- **THEN** 工具返回稳定的 `skills/...` 路径，修改落在 skill 库，不登记为会话 Artifact

#### Scenario: 路径逃逸
- **WHEN** Agent 使用父目录、绝对路径或越界链接访问 skill 库
- **THEN** 工具拒绝访问且不触及库外文件

### Requirement: 沙箱执行 skill 脚本
运行时 MUST 让主 Agent 通过 `bash` 在已配置的 local/E2B 沙箱执行 skill 包脚本，并把脚本输出、错误和有效产物返回给 Agent。

#### Scenario: 执行注册脚本
- **WHEN** Agent 阅读 skill 后调用 `bash` 执行 `skills/<name>/scripts/` 中的脚本
- **THEN** 沙箱可访问该脚本，返回退出码和 stdout/stderr，并按现有工作区合同处理生成文件

### Requirement: 旧入口退出默认工具集
主 Agent 和 skill review 的默认工具定义 MUST 不包含旧六个 skill 专属工具；旧实现 MUST 明确标记废弃，提示词 MUST 指向替代入口。

#### Scenario: 默认注册
- **WHEN** 运行时构建开启 skill 的 Agent 工具集
- **THEN** 可用工具包含 `skills_search`、`skill_view`、适用的 `workspace_*` 和 `bash`，不包含旧六个工具名

#### Scenario: 后台 skill review
- **WHEN** 后台 review 检查或修改 skill 包
- **THEN** 它使用新读取与工作区入口，并保留读取后编辑、刷新注册表及禁止无关工具的约束
