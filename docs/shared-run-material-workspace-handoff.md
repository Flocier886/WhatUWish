# 材料工具共享 Run 工作区修正交接

变更：`share-run-workspace-with-material-tools`。当前分支：`261024-flocier-user-material-workflow`。本轮仅修正材料工具跨服务工作区接入，不改变会话级工作区生命周期。

## 2026-11-03 简单真实测试补记

- 本机 Java `8091`、Python `18081` 与已启动的存储服务下，上传 `material-shared-smoke.csv`（Ada,4 / Bob,6）并发起真实 Agent Run `ed1c9d36-7f5d-4114-ae94-02b5df79c762`。Agent 成功从 `inputs/` 读取原文件，写入 `outputs/summary.csv`，再由 `workspace_register` 登记输出 Artifact `c28c3b92-559f-3bba-a9e3-cd5c0a169d05`；Run 最终为 `COMPLETED`，Replay 查询显示 3 条工具事实和 2 条文件事实。受控下载 HTTP 200，内容为 `total,10`。
- 运行中的 Python 材料端点曾直接处理 Java 物化到共享工作区的文件，请求返回 HTTP 200；这证明跨进程共享路径可被 Python 访问。该直接调用不等同于 Agent 通过 Java `MaterialTool` 完成的端到端调用。
- 真实 Agent Run 暴露材料工具未进入主工具集合：模型实际只有 `workspace_*` 可用。已在 `DefaultToolCollectionFactory` 中补上材料工具注册，限定为材料能力启用且当前 Run 工作区已准备好；工具集合定向测试 5/5 通过，包含启用、无工作区和关闭开关三种状态。当前运行中的旧 Java jar 尚未加载此修正，因此修正后的 Java→Python 材料工具 Agent 闭环仍待重新打包、启动后验证，不能把上述 Run 记作该闭环通过。

## 已验证的完成事实

- 第一包仍在 Run 开始时物化被选会话文件，记录 input Artifact，并在 Run 结束时清理目录。材料工具现在接收 Java 注入的工作区根和已解析相对路径，Python 从相同目录读写。旧的逐次文件 multipart、Python 第二临时目录与 Base64 输出回传已移除。
- 同会话可见 output Artifact 被本轮材料工具引用时，Java 首次将其物化到当前 Run `inputs/artifacts/`，后续调用复用工作区文件；模型不需要知道底层对象键。
- Python 只返回本次新增或改写的 `outputs/` 相对路径和 Artifact ID；Java 从共享目录读取文件，通过现有 Local/S3 内容 Port 保存，仍由现有工具运行时完成 Ledger 和交付投影登记。材料生成文件留在本轮工作区供后续工具使用。
- Python 材料定向测试 24/24 通过；Java 材料路径与输出定向测试使用 `-DskipTests=false` 实际执行 12/12 通过。Java 全模块编译、OpenSpec 严格校验与 `git diff --check` 通过。真实测试与后续发现以顶部补记为准。

## 本阶段尚未完成及完成条件

- 若实际部署 Java/Python 分容器或分主机，必须给两端提供同一绝对路径的共享目录，并在该部署拓扑下用真实文件完成材料读写闭环；未具备共享文件系统的部署不能启用此材料路径合同。
- 用户代码审核和产品验收尚未进行。提交、推送、归档以 Git 和后续用户指令为准。

## 阶段外问题

- master 风格的会话级工作区、跨 Run 文件发现与编辑连续性是约定的第二步；本轮仍按 Run 清理，不应把本次共享目录理解成跨轮持久化。
- 同一 Run 中多个材料调用并发写同一输出路径的冲突治理仍需随会话级工作区设计一起评估；当前不扩展为文件版本系统。

## 已修复的中间故障

- 上一版第二包交接中“Java/Python 无需共享目录”“每次传原字节”“Local 输出 Base64 回传”描述的是修正前实现，已被本变更替代；历史验收记录本身不回写为新合同。
