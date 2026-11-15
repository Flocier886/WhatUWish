## Context

参考项目当前主 Agent 注册 `skill_view`、`skills_search`，由 `workspace_*` 映射 `skills/` 到运行时库，并由与 `code_execution` 共用沙箱的 `bash` 执行脚本。本站已有前两个入口和 bash/Python 同步能力，但仍默认注册六个旧入口；工作区工具仅操作会话目录，后台 skill review 也依赖旧入口。

## Goals / Non-Goals

**Goals:**
- 主 Agent 和后台 review 都通过统一入口完成发现、读取、文件操作；主 Agent 的脚本由 bash 执行。
- 旧六工具标注 `@Deprecated` 且不再自动注入，保留显式兼容路径供历史调用。
- 使 `skill_view` 按需从文件读取正文，返回 master 的 `skillDir`、`linkedFiles`、`availableScripts` 指引；同步参考项目的提示词。
- 实测 local/E2B 已配置环境下的替代链路，并清楚记录测试边界。

**Non-Goals:**
- 不同步新 skill 包，不改多用户 skill 管理界面，不删除 Python 旧脚本端点的兼容代码。

## Decisions

1. 搬用参考项目的 `SkillVirtualPaths` 路径契约，适配本站 `RunWorkspaceService`：`skills/<name>/...` 直接映射到已配置的 skill 库，其他路径保持会话工作区规则。虚拟路径也复用现有真实路径守卫，防止符号链接逃逸。
2. `workspace_read/list/glob/grep/write/edit` 通过统一解析访问 skill 库，输出仍用 `skills/...`；`workspace_register` 只交付会话 `outputs/`，skill 编辑不生成 Artifact。后台 review 保留现有读后写版本检查和刷新机制，但将工具名及参数改为通用 `workspace_*`，避免重写审核语义。
3. `skill_view` 用注册的 `basePath` 按需读取 `SKILL.md` 和附件，保留二进制标识、缺失文件的可用路径提示；主文档不再依赖 `SkillTool` 预加载内容。大文件通过 `workspace_read` 分段续读。
4. 六个旧入口不再由默认工厂注入；显式旧工具配置和旧 Python 端点暂保留。旧实现标注废弃与迁移指引，测试确认默认定义中不存在旧名。
5. 脚本走现有 `bash`、Python `bash_skill_sync` 和 local/E2B 沙箱；本次核对与 master 的物化、回写和输出行为并补缺，不另造第三套执行器。

## Risks / Trade-offs

- [后台 review 使用的文件版本检查不能丢失] → 复用 `SkillReviewFiles` 状态和刷新，专门测并发修改及新建包。
- [skill 库与会话目录路径混淆] → 只把 `skills/` 作为虚拟前缀，其余路径继续走原工作区解析。
- [旧会话曾生成旧工具调用] → 保留兼容类和显式工厂分支，默认模型定义移除旧名；历史回放无需重演工具。
- [真实 E2B 受外部服务与密钥影响] → 优先完成可执行的 local 真实测试；远端验证必须报告具体前提和结果。

## Migration Plan

依次替换读取器、虚拟路径与 review 合同，移除默认注册，保留显式兼容分支；定向回归和真实 Agent 验收通过后更新交接。回滚本变更即可恢复默认旧工具注册。
