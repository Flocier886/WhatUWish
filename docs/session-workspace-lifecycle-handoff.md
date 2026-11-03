# 会话工作区生命周期修正交接

变更：`align-session-workspace-lifecycle`。当前分支：`261024-flocier-user-material-workflow`。本文件是会话级工作区修正的当前入口；此前首包与共享 Run 工作区交接保留其当时的验证事实，不能继续作为当前生命周期合同。

结算记录（2026-11-03）：用户确认本次会话工作区与材料工具接入修正可以结算。实现任务 8/8、共享工作区修正任务 6/6 均已完成，代表性两轮真实闭环见下文。Live 终态产物 ID 差异保留为明确的后续修复项；提交、推送与归档状态以 Git 和后续操作记录为准。

## 真实测试前的工具定义修正（2026-11-03）

- 根据用户审核意见撤回 16 个只有名称和描述不同的 Java 类，继续用现有 `MaterialTool` 分别暴露 16 个工具名；master Java 侧实际供模型使用的 description 集中保存在已有目录生成逻辑中。OCR 描述删去本项目尚未接入的 paddleocr-vl 后端。
- 参数 schema 仍取搬入的 master Python 可执行内核，保留 Java 版未列出的实际参数与嵌套结构。目录生成时保留上游参数说明，追加本项目的会话工作区/Artifact ID 约束。移除不适用的 file://、minio:// 示例和旧“本轮相对路径”文案。`pdf_reader` 不再强制要求 `file_path`，允许 `merge_files` 单独发起合并，具体操作的缺参错误由内核返回。
- 静态与定向验证：Java 编译通过；Java 工具集合/材料输出 12/12、Python 材料 26/26 通过。测试覆盖 16 个工具名、关键模型可见描述、PDF 合并 schema、会话路径文案，以及 Java 静态目录与 Python 生成目录一致。两轮真实 Agent/Java/Python 跨轮验证见下文。

## 已验证的完成事实

- 2026-11-03 当前源码真实联调：独立 Java `8092` 与 Python `18082` 成功启动；会话 `9d54cb18-6b1e-4d42-944f-3c304bc8e819` 上传 `requirements.txt` 为 READY。第一轮 Run `72616cc1-2e7b-4c94-b895-5902a36e0154` 调用 `text_processor` 读到文件前两行并完成。第二轮 Run `5fd085c9-50f1-4198-9c37-bef04079c4d9` 不再选择 fileId，仍通过 `workspace_list` 找到旧输入、用 `text_processor` 读取、`workspace_write` 写入并以 `workspace_register` 登记 `requirements-summary.txt`。Artifact `46a9e55e-0599-392f-8c12-60cc08e46734` 的受控下载返回预期的 33 字节，历史回放含 `ARTIFACT_CREATED` 及终态产物 ID。
- 对照新版 master 的 `WorkspaceService` 与 `WorkspaceSessionFileMaterializer`，Java 工作区现按 sessionId 使用稳定目录。同会话下一轮可列举、读取和编辑旧 `outputs/` 与仍有效的已物化 `inputs/`；Run 结束只释放上下文及占用。不同会话目录隔离，同一进程内同会话第二个活动 Run 会明确失败。
- 本轮选中的 READY fileId 仍生成本轮 input Artifact 并写入用户消息清单；旧文件未再次选用时不会生成新的 input 事实，也不会把全部历史文件注入提示词。重复选用复用稳定 fileId 路径并核验原字节，不覆盖工作副本。
- `workspace_edit` 编辑输入时在 `outputs/` 创建可继续修改的副本；Python 材料工具也直接使用同一会话目录，改写输入时只在首次建立副本，避免后续调用覆盖旧工作内容。`workspace_register` 按登记时的字节写入独立 Artifact 对象；同路径再修改后的登记生成不同内容身份。
- 软移除先撤销会话文件状态，再尽力删除已物化输入；列举与读取仍按文件状态复核。定时目录回收仅处理过期且无活动 Run 的会话，单个目录处理失败会记录并在下一轮重试，不影响其他目录。已登记 Artifact 内容存于独立 Content Store，不随会话目录回收。
- 本机定向验证：Java 36/36、Python 材料 25/25、前端附件组件 3/3 与构建通过；OpenSpec `--strict` 校验通过。Java 用例覆盖跨轮保留、同会话占用、跨会话隔离、准备失败后重试、软移除、过期回收跳过活动 Run、单目录清理故障隔离、跨轮输出材料访问、输入副本和登记快照。Python 用例覆盖同一输入的连续材料改写。

## 本阶段尚未完成及完成条件

- 用户已确认本次修正阶段结算。上述两轮真实测试覆盖跨轮发现、读取、写入、登记、回放和下载；输入编辑副本、登记后再次修改的快照不变性及更多文件格式仍留待总体测试。
- 第二轮 Live `RUN_COMPLETED.payload.artifactIds` 为空，而历史回放中同一终态包含刚登记的 Artifact ID。`ARTIFACT_CREATED` 已在回放中且受控下载正常；还需核对 Live 终态产物聚合时序，确保前端在运行结束时也能显示一致的交付列表。
- 分容器或多 Java 实例拓扑尚未验证。Java/Python 必须看到同一绝对路径的共享卷；多 Java 实例必须实现会话级互斥或将同会话路由到单实例，当前进程内占用不覆盖跨实例并发。
- 前端全量 lint 仍被本阶段未改动的生图工作台现有规则问题阻断：`ImageGenerationWorkbench.test.tsx` 有未使用变量，`ImageGenerationWorkbench.tsx` 有 `useEffect` 依赖警告。附件组件 TypeScript/Vite 构建通过；这些 lint 问题不作为本阶段代码回归。

## 阶段外问题

- 旧 Run 目录中已删除且未登记的临时文件不会自动恢复；旧已登记 Artifact 继续通过现有受控内容服务访问。
- `workspace_write/edit` 自动登记、ZIP 下载及跨实例分布式锁属于后续产品和部署决策，不在本次会话目录修正内。

## 已修复的中间故障

- 先前材料工具对已选输入要求“必须是本轮 input Artifact”，导致旧会话输入无法跨轮使用；现在按会话 READY 元数据和工作区文件核验。
- 先前 Python 改写输入时每次覆盖 `outputs/` 工作副本；现在仅首次复制。
- 先前定时回收与 Run 准备之间存在检查后删除的并发窗口；现在用同一会话占用原子协调。

## 继续入口

按 `openspec/changes/align-session-workspace-lifecycle/` 的 proposal、design、spec 和 tasks 核对合同；实现入口为 `RunWorkspaceService`、`ReactAgentWorkflowExecuteStrategy`、`WorkspaceFileTool`、`MaterialFileAccessResolver`、Python `app/material/service.py` 和前端 `TaskComposer`。提交、推送及归档状态以 Git 和后续用户指令为准。
