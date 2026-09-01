# Research: Master 风格 Skill Runtime

## Decision 1: Agent-facing 层采用 master 风格工具模型

**Decision**: 默认给 agent 暴露 `skill_tool`、skill-scoped 文件工具和 `skill_script_runner_tool`，让模型在主链路中完成“发现 skill -> 读取说明 -> 检索资料 -> 执行注册脚本 -> 回答用户”。

**Rationale**: 这种模型更贴近社区 skill 包生态。`SKILL.md` 是模型可读说明书，`references/` 是模型可探索资料，注册脚本是可执行能力。相比把所有 skill 调用都交给 `skill_execute_tool`，这种方式更透明、更可调试，也更利于模型逐步推理。

**Alternatives considered**:

- 继续强化 `SkillExecutor` 子空间：保留审计和编排优势，但默认路径太重，模型看到的是黑盒执行入口，不利于社区包接入。
- 只保留 `skill_tool` 和 `skill_execute_tool`：改动少，但无法满足按需读取、搜索 references、运行注册脚本的自然 agent 工作流。
- 完全照搬 master：可快速对齐，但会浪费当前项目已有的 Python tool runtime、ledger 和 artifact 能力。

## Decision 2: `skill_execute_tool` 保留为兼容和高级封装入口

**Decision**: 不删除现有 `skill_execute_tool` / `SkillExecutor`，但本轮不把它作为默认 agent 推荐路径。普通 skill 使用优先走 master 风格工具链；高阶封装、历史测试和未来复杂编排可继续复用旧入口。

**Rationale**: 用户明确希望先转向更稳的 master 风格，等整体效果稳定后再考虑把子空间执行作为产品优化。保留旧入口可以降低回退风险，但必须避免它继续主导 prompt 和默认工具选择。

**Alternatives considered**:

- 直接删除旧入口：架构更干净，但风险大，已有测试和能力会被破坏。
- 继续把旧入口作为主入口：和本轮目标冲突，仍会让 agent 使用 skill 像调用黑盒。
- 把旧入口重命名为内部实现：有助于语义收敛，但实现期影响面较大，可留到任务阶段评估。

## Decision 3: Skill 包以 `SKILL.md` 为主说明书

**Decision**: `SKILL.md` 是 skill 的必备主入口，系统从中获取名称、描述和完整说明；列表阶段只展示摘要，详情阶段按需返回完整内容。

**Rationale**: 社区 skill 的核心资产是给模型看的说明书。让 `SKILL.md` 成为中心，可以减少项目专属 `skill.yaml` 对社区包的绑定，同时保持模型使用体验自然。

**Alternatives considered**:

- 以 `skill.yaml` 为主，`SKILL.md` 为辅助：结构化更强，但社区包接入成本更高。
- 启动时把所有 `SKILL.md` 注入系统 prompt：模型可见信息更多，但上下文污染和成本不可控。

## Decision 4: 脚本发现兼容 `scripts/` 和 `scripts.yaml`

**Decision**: 系统支持两种脚本发现方式：自动扫描 `scripts/` 中受支持扩展名的脚本；读取 `scripts.yaml` 中显式声明的脚本名称、路径、runtime 和描述。显式声明优先解决名称、描述和冲突。

**Rationale**: `scripts/` 是社区包最轻结构，`scripts.yaml` 是更可控的声明方式。两者并存可以兼顾轻量接入和稳定契约。

**Alternatives considered**:

- 只支持 `scripts.yaml`：清晰但对小 skill 包偏重。
- 只支持自动扫描：接入轻，但脚本名、描述和参数约定不够明确。
- 强制使用当前项目 `skill.yaml` actions：类型化强，但偏离 master 风格和社区习惯。

## Decision 5: 脚本运行必须通过注册脚本名，不接受任意路径

**Decision**: agent 调用脚本时只能提供 `skill_name` 和 `script_name`，系统从 registry 中解析注册脚本路径，再交给脚本运行器。请求中不得接受任意脚本路径作为执行目标。

**Rationale**: 这是安全边界的核心。模型可以选择能力，但不能越过 registry 直接执行路径。路径保护和注册脚本清单共同保证社区包可控运行。

**Alternatives considered**:

- 允许 agent 传脚本路径：灵活但风险高，容易路径穿越或执行非预期文件。
- 把脚本内容读给模型后由模型决定命令：上下文成本高，也不利于审计。

## Decision 6: 复用现有 Python 工具服务，按需增强隔离和产物收集

**Decision**: 本轮继续使用当前 Python tool runtime 的 `skill_script_runner` 作为脚本执行基础，要求它满足注册脚本执行、参数传递、超时、输出收集、产物引用和失败诊断。若现有能力不足，在任务阶段定点增强，不新增第二套脚本服务。

**Rationale**: 项目已有 Python 原子工具和运行时注册表，重建一套服务会扩大范围。更合理的路线是让 Java agent-facing 工具层对齐 master，Python 执行器补足 master 所需能力。

**Alternatives considered**:

- 直接移植 master 的 Python `reactor-tool`：行为接近参考项目，但与现有工具服务重叠。
- Java 直接执行脚本：简化跨服务调用，但破坏 Java/Python 职责边界，也不利于多 runtime。

## Decision 7: skill-scoped 文件工具优先 Java 包装，底层可复用现有 Python 原子工具

**Decision**: agent-facing 层提供语义明确的 `skill_read_tool`、`skill_list_directory_tool`、`skill_glob_tool`、`skill_grep_tool`。这些工具必须先由 Java 侧根据 skill registry 做路径归属校验，再执行读取/搜索；实现可直接 Java 文件 IO，也可桥接现有 Python 文件工具。

**Rationale**: agent 需要看到的是 skill 语义工具，而不是全局文件工具。路径校验必须贴近 registry，否则容易把普通工作区文件能力误当成 skill 包能力。

**Alternatives considered**:

- 直接暴露现有 `file_read`、`directory_list`、`file_search`：复用简单，但缺少 skill 根目录语义和路径边界提示。
- 只用 `skill_tool` 返回内容，不提供文件工具：无法按需探索 references，容易一次性注入过多上下文。

## Decision 8: 本轮不做远程 skill 市场和在线安装

**Decision**: 本轮只支持本地或配置目录中的 skill 包发现、读取、搜索和注册脚本执行。远程社区市场、安装、更新、签名校验和权限分发留给后续 feature。

**Rationale**: 用户当前目标是先把项目自己的 master 风格版本做稳。远程市场涉及下载、安全、版本、权限和供应链治理，会显著扩大任务范围。

**Alternatives considered**:

- 同时实现远程安装：更完整，但会让本轮偏离 skill runtime 主链路。
- 完全不考虑社区包结构：范围小，但无法达成“支持与社区各个 skill 对接”的目标。
