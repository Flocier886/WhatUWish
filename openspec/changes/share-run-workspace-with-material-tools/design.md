## Context

第一包的 RunWorkspaceService 已经在 Java 侧物化 `inputs/` 并提供 `outputs/`，但第二包的 MaterialFileAccessResolver 和 PythonToolClient 每次调用都读取原字节、组装 multipart；Python material/service.py 又建立独立临时目录。新版参考项目由 Java 注入 workspace_root，Java/Python 共享文件系统，Python 按路径使用材料处理内核。

## Goals / Non-Goals

**Goals:** 材料工具与 workspace 工具在同一个 Run 目录连续读写；服务间只传路径和业务参数；Java 从生成路径登记正式 Artifact，保留模型可见的稳定引用。

**Non-Goals:** 本轮不把工作区改为会话级，不改变上传表、Run input Artifact、前端选择方式或解析内核功能。

## Decisions

1. Java 仍是当前 Run 目录的创建者。材料参数解析器将模型的相对路径和已授权 Artifact ID 映射为当前目录里的文件路径；跨 Run Artifact 如需读取，先物化到当前 Run 的专用输入路径。请求携带 Java 注入的 workspaceRoot 和解析后的参数，模型不能设置根目录。Python 在同一绝对路径直接读文件；部署要求两进程共享且使用相同挂载路径。沿用参考项目 Java 注入 workspace_root、Python 路径解析的职责分工。
2. Python 的材料工具直接写当前 Run `outputs/`。它只返回本次生成或改写的相对路径与文件身份，不再将文件内容编码进 HTTP 响应，也不直接写 Artifact Store。Java 校验路径仍在当前工作区，按已有内容 Port 保存 Local/S3 Artifact；正式交付仍由现有 Runtime Collector 登记。生成文件继续留在工作区供本轮后续工具使用。
3. 保留服务间密钥、会话/Run 输入校验和基本路径边界，删除逐文件字节授权、multipart、第二临时工作区及两种输出传输模式。材料工具自动登记自己的输出；普通 workspace_write/edit 仍按现有显式 workspace_register 行为。
4. 对同一次调用之前已存在的 `outputs/` 文件，仅登记本次新增或发生变化的文件，避免后续只读调用重复声明历史输出。材料输出的结构化 spill 引用以本次登记的 Artifact ID 替换内部路径。

## Risks / Trade-offs

- [Java/Python 路径不共享] → 部署时显式配置相同绝对根目录和共享卷；入口读不到根目录时明确失败，不回退到逐次传字节。
- [Run 结束清理导致跨轮路径失效] → 本轮维持现有语义；会话级工作区单独设计。
- [目录中已有输出被重复登记] → 仅处理本次变化的文件；登记仍按 Tool Call 关联。
- [模型提供越界路径] → Java 解析输入，Python 对根目录和返回相对路径作最基本的目录边界检查。

## Migration Plan

先切换 Java/Python 材料请求与输出合同，再更新材料测试和共享目录部署说明。两服务必须同时部署兼容版本；回滚使用同一版本的 Java/Python，不需要数据库迁移。
