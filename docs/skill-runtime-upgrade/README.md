# Skill Runtime Upgrade

本目录记录 skill runtime 升级的实现范围、验证入口和阶段性说明。

## 当前默认方向

当前默认实现方向是 `specs/002-master-style-skill-runtime`。

这条路线把 agent-facing 的 skill 使用方式调整为接近 `ai-agent-master` 的 master 风格：

- `SKILL.md` 是 skill 的主说明书。
- `skill_tool` 负责列出 skill 摘要，并按需读取单个 skill 的完整说明。
- `skill_read_tool`、`skill_list_directory_tool`、`skill_glob_tool`、`skill_grep_tool` 负责在 skill 包边界内探索资料。
- `skill_script_runner_tool` 只执行已注册脚本，模型不能传入任意脚本路径。
- `skill_execute_tool` 和 `SkillExecutor` 暂时保留为兼容或高级封装入口，不作为普通 skill 使用的默认路径。

## 历史路线

`specs/001-skill-runtime-upgrade` 代表更正式的能力单元路线，重点是 `SkillExecutor`、`SkillExecutionResult`、ledger facts 和 action 模型。

这条路线仍然保留参考价值，但本轮不继续强化“默认进入独立 skill 子空间执行”的设计。等 master 风格基础链路稳定后，再评估是否把子空间执行作为产品优化迭代。

## 范围守护

本轮只聚焦 skill 板块：

- skill 包发现和解析。
- `SKILL.md` 说明书读取。
- skill 包内受限文件工具。
- `scripts/` / `scripts.yaml` 注册脚本发现。
- 注册脚本执行和结构化结果。

本轮不实现远程 skill 市场、在线安装、签名校验、权限分发或复杂多 skill 编排。
