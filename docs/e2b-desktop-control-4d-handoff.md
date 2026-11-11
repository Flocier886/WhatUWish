# 4D E2B 可视桌面与用户接管交接

记录日期：2026-11-11。对应 OpenSpec：`openspec/changes/add-e2b-desktop-control-4d/`。本文件记录实施和代表性验证，不代替用户最终审核或生产部署验收；提交、推送和归档以 Git 与用户指令为准。4C 的已知问题不阻塞本阶段。

## 一、已经验证的完成事实

- 复用 master 的复合 E2B 模板，已构建 `reactor-code-playwright-desktop`。真实 smoke test 验证 noVNC、可见 Chromium、OpenCLI 和 `run_code()`；本站 Python `desktop_session/open|close` 复用 3A 的 owner 沙箱、lease 与用户操作 hold。
- 本机 E2B 新项目默认私有公网流量，直接 `get_host(6080)` 曾返回 `403 MISSING TRAFFIC ACCESS TOKEN`。现由 `code-execution.e2b-allow-public-traffic` 显式控制沙箱创建参数，本机私密配置开启；全新 owner 的 noVNC 页面返回 200，Edge 中的 noVNC 画出 1024×768 桌面，键盘输入进入远端 Chromium。旧沙箱的创建时网络设置不会被追溯修改。
- Java `RequestDesktopControl` 仅在 E2B 桌面条件满足时装配；它是本轮唯一工具调用，源 Run 进入 `WAITING_USER_INPUT`，接管记录关联源 Run、toolCallId、owner、会话与续跑 Run。独立状态表已在本机 MySQL 执行，见 `docs/sql/desktop-control-4d.sql`。
- 补齐 master 同沙箱 `bash`：主 Agent 在 E2B 桌面与 `code_execution` 启用时可见 `bash(command, timeout_sec)`；Java 经已认证材料桥注入本轮会话工作区及授权输入，Python 复用 `code:sessionId` owner 并用 E2B `commands.run` 在 `DISPLAY=:0` 执行。工具 observation 保留退出码、stdout、stderr、超时；`outputs/` 本次变更经本站内容存储与 Artifact Ledger 交付。非零退出码仍返回真实命令结果，不能被表述成命令成功。
- 对照 master 的完整 Bash 职责后，已补齐 local shell 与 skill 链路：Java 从本站 SkillRegistry 提供已启用 skill 的注册路径；Python local 后端在会话工作区建立临时 `skills/<name>/` 链接视图，执行结束清理视图，修改直接落到原库。E2B 后端按命令引用和文件哈希增量上传 skill，执行后按哈希把新增或修改文件回写库；沿用同一个 owner 沙箱与 `outputs/` Artifact 合同。本站 local 执行仍须显式开启既有开发开关 `AI_AGENT_CODE_EXECUTION_ALLOW_LOCAL`。
- 新增的真实 E2B 联合测试 `test_real_e2b_code_bash_and_desktop_share_session` 通过：`code_execution` 写文件 → 打开并关闭 noVNC 桌面 → `bash` 读取该文件、执行 `xdotool getdisplaygeometry`、调用沙箱内 OpenCLI 并生成 `outputs/from-bash.txt`；之后同一 `bash` 工具用 `opencli doctor` 启动 daemon、绑定可见 Chromium、打开 `https://example.com` 并读到 `Example Domain` 标题。各步持有相同 E2B sandboxId。Python `test_bash_sandbox.py` 4/4 和代码/桌面定向回归 24/24 通过；Java `DefaultToolCollectionFactoryTest` 6/6、`MaterialToolOutputTest` 11/11 通过，Java 编译和 OpenSpec strict validate 通过。
- 真实会话 `desktop4d-live-fccad80d8e3e` 验证完成接口重复提交返回同一个续跑 ID 和 Run ID，续跑 SSE 最终 `RUN_COMPLETED`，查询与回放保留源/续跑关联。重建服务后真实会话 `desktop4d-final-a0ea56c99b` 又验证 Live 与 Replay 将成功交出桌面的 `TOOL_RESULT` 显示为 `SUCCEEDED`，而源 Run 保持等待末态。
- 工作台待接管时自动展开桌面；桌面和手机尺寸都可见对话卡片与 noVNC iframe，手机只挂载一条连接，能够看到实际远端画面。手机端点击“我已完成”后续跑，再刷新仍显示完成状态。到达 hold 截止时间时卡片禁用完成按钮，预览卸载 iframe；有定向前端测试。
- Python 3A 代码执行与 4D 桌面会话联合回归 20 通过；另一次包含 E2B live 测试的定向运行有 5 通过、7 个未满足真实 E2B 测试开关的既有用例跳过。Java `DesktopControlApplicationServiceTest` 和 `RuntimeEventToolPresentationTest` 通过；前端桌面卡片/工作区定向测试 12 通过，生产构建与改动文件 lint 通过，OpenSpec 严格校验通过。Java JAR 在停止占用它的运行实例后重新打包通过。
- Bash 补齐后的本轮验证：Python local/skill 定向测试 7/7 通过；真实 E2B 测试证明已注册 skill 脚本在远端执行、远端修改回写本地 skill 库、`outputs/` 文件回到会话工作区。Java `MaterialToolOutputTest` 和 `DefaultToolCollectionFactoryTest` 定向测试通过，覆盖注册路径传递、Bash 默认装配和 HTTP 超时；`git diff --check` 通过。
- 真实 Agent 产品路径补测：使用当前 Java/Python 服务及模型，对 Agent 提交未点名 `bash` 的“检查当前执行环境并交付文件”任务。首次启动遗漏本机既有 `AI_AGENT_MATERIAL_BRIDGE_TOKEN`，模型虽然选择了 Bash，但 Java 在请求前明确拒绝执行；以两端相同的现有密钥和 Python 代码执行开关重启后，Run `1686283d-79d9-4d8d-8278-c3d5ee945511` 由模型自主选择 Bash，在真实 E2B 读取操作系统、当前目录及一级条目并生成 `environment-check.txt`，Live/Replay 完整、文件下载 HTTP 200。该次模型又调用 `workspace_register`，把已由 Bash 自动登记的同一文件登记第二次。工具说明和有产物的观察已明确“自动登记、无需再调用 workspace_register”；重新打包后同类自然语言任务 Run `d035ddfa-e9d5-459a-a817-89738492d1fb` 自主选择 Bash、正常结束，Live/Replay 只有一份该文件 Artifact，下载 HTTP 200。定向 Java 测试随之通过。

## 二、属于本阶段但尚未完成的任务及条件

- 用户尚未在自己的浏览器里审核桌面接管和交互体验，尤其是移动端操作手感；本机自动化证据不等于最终验收。审核后再决定是否提交、推送或归档。
- `bash` 已经通过一个完整模型 Run 的自主选择与交付验证，但只是简单的环境检查任务；复杂、多工具、用户接管后续操作和具体登录站点的 OpenCLI 任务仍未做产品质量评测。不能把单次成功当作稳定性或与 master 整体效果对等的证据。后续统一评测入口见总路线的“产品级真实评测”记录。
- 上线前须决定桌面公开访问策略：当前直连 noVNC 依照 master 的 URL 方式，开启 `allow_public_traffic=true` 后，知道沙箱 URL 的人可访问其开放端口。个人本地开发可用；公开部署应先设计带 WebSocket 的受控代理或等效访问控制，再用真实部署环境验收。不要把 E2B 流量令牌放进模型 observation 或静态前端配置。

## 三、执行中发现但不属于本阶段的问题

- 4C 各站点、Reddit 与 Kernel 云端登录态的剩余差异，继续按 4C 交接处理。
- master 的 skill 库是单一 `runtime/skills`，本站可从 SkillRegistry 注册多个目录，因此 Bash 由 Java 传递已注册 skill 的实际路径。新增 skill 的回写目标使用首个配置的库根目录；若将来启用多个库根目录，需按本站的注册规则核对新建 skill 的归属。现有 `skill_script_runner_tool` 是另一个已存在的执行入口，不妨碍 Agent 使用 Bash 中的 `skills/<name>/` 脚本。
- 其他页面和工具的前端交互与 master 仍有较大差距。路线文档已增加 4E 工作台体验对照改造，安排在 4D 后、5 阶段前；5/6 新功能的前端随各自功能同步开发。
- 全仓 `npm run lint` 被图片工作台既有的未使用变量及 effect 依赖告警阻断；4D 改动文件的定向 lint 通过。本阶段未改动图片工作台。

## 四、已经修复且不应重复挂账的中间故障

- E2B 新项目私有流量默认值引起的 noVNC 403，已由创建时显式公开流量配置解决并用新沙箱验证。
- 成功接管被 Live/Replay 显示为 `TOOL_RESULT FAILED`，已在两处展示映射中识别 `WAITING_USER_INPUT` 为成功工具结果。
- 手机端隐藏的桌面工作区仍创建第二个 noVNC iframe，已按视口只挂载可见工作区。
- Windows 上运行中的 JAR 被 Maven 重打包占用，测试实例一度出现类加载失败；停止占用实例、重新打包并重启常用端口后，真实 Agent 闭环再次成功。
- 初版 4D 清单只审计桌面模板、接管工具和 UI，漏掉 master 接管后用来检查同一沙箱的 `bash`；现已补进同一 OpenSpec 变更并真实验证。浏览器级联合测试第一次在读取 profile 前漏执行 `opencli doctor`，daemon 未启动导致退出码 1；按 master 顺序补齐后绑定与页面读取通过。
- 首轮 Bash 只验证 E2B 命令和桌面联动，漏掉 master 已有的 local shell 与 skill 目录同步；本轮已补齐。真实 E2B skill 测试中曾把浏览器 smoke 脚本误放进 skill 用例并引用另一用例变量，已移回对应的桌面联合测试。
- 首次 Agent Bash 产品测试未注入已有服务间密钥，Java 拒绝请求；按既有配置给 Java/Python 两端注入同一密钥后成功。首次成功 Run 又因 Bash 观察未说明自动登记而重复调用 `workspace_register`，已修正工具说明与观察，并在第二次真实 Run 中验证只交付一份产物。

## 继续入口

先核对本文件、OpenSpec `tasks.md` 与 Git 工作区。当前 Java `8091`、Python `18081`、Vite `5173` 是本机开发实例，前端地址为 `http://127.0.0.1:5173/`；进程状态以现场为准。私密 E2B 配置在被 Git 忽略的 `ai-agent-station-study-tools-python/config/application.local.yaml`，不得提交。
