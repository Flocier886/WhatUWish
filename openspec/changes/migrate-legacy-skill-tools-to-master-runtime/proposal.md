## Why

当前主 Agent 同时暴露新旧两套 skill 工具，后台 skill review 仍依赖旧工具；`skill_view` 截断后还指向旧入口。模型无法按新版参考项目的统一发现、文件操作和沙箱执行流程稳定使用 skill，需完成替代迁移。

## What Changes

- `skills_search`、`skill_view` 负责发现和按需读取；`skill_view` 提供完整正文、附属文件与可执行脚本指引。
- `workspace_*` 通过 `skills/` 虚拟路径访问 skill 库，承接目录、glob、grep、分段读取、写入和编辑。
- `bash` 在现有 local/E2B 沙箱执行 skill 脚本；主 Agent 与 skill review 不再注册六个旧 skill 工具，并在旧实现上标注废弃。
- 按参考项目更新 skill 提示词和后台 review 工具合同；保留源代码及显式兼容调用，避免历史结果解析中断。
- 通过定向回归和真实 Agent 任务验证发现、阅读、文件操作、脚本执行及产物。

## Capabilities

### New Capabilities

- `skill-runtime-migration`: 定义统一 skill 发现、虚拟工作区操作、脚本执行和旧入口退出默认工具集的行为。

### Modified Capabilities

无。

## Impact

涉及 Java skill 注册与读取、工作区服务及工具、ReAct 和后台 review 提示词、Python bash 沙箱与相应测试；无需数据库迁移或新第三方依赖。
