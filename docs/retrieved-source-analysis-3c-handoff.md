# 3C 现有检索来源进入代码分析交接（2026-11-04）

本阶段依据 `openspec/changes/connect-retrieved-sources-to-code-analysis-3c/` 实施。当前实施任务 7/7；代码、定向回归和网页/DeepSearch 两类来源的真实闭环均已验证。用户代码审核、最终验收、提交、推送和归档均未进行。

## 已验证的完成事实

- 对照新版 master `CodeInterpreterTool`、`code_interpreter.py` 的“取得产品文件 → 物化输入 → 生成摘要/权限策略 → 执行”顺序。本站沿用 3A/3B 已搬入的分析内核；因文件事实由会话 Ledger 和 Content Store 管理，仅在 Java `MaterialFileAccessResolver` 增加显式来源授权与原字节物化，没有搬 master 的 URL/OSS 下载路径。
- `code_execution`、`code_interpreter` 新增可选 `sourceArtifactIds`。Java 仅接受同会话、可见、未删除的 `web_fetch` `web_page/source` 或 DeepSearch `research_source_package/output`，检查类型、来源、文件大小及内容可读性，复用 `inputs/artifacts/` 物化及现有文件预算。Python 收到的是 `__authorizedInputPaths`，不接收原始来源 ID；原始 ID 留在工具调用参数供账本追溯。3A/3B 沙箱、输出登记和 Live/Replay 机制未另起一套。
- `artifact_read` 可按 ID 分段读取同会话受支持的网页 source；内部 locator 仍由 Java 私下解析。`web_fetch` 的 observation 和公开 structured 不再包含 `storageKey`/`storageType`，会给出来源 ID、最终 URL、摘要和导入后的工作区相对路径。DeepSearch 终态 observation 现在给出已交付来源包 ID 与分析参数提示，模型可以实际选用它。
- Java 定向测试 32/32 通过，覆盖两类来源映射、跨 Run 重新物化、非法来源、软删除、内容不可读、大小超限、3B Rich Tool 与 DeepSearch observation；Python 定向测试 37/37 通过，2 个需外部条件的 live 用例跳过。真实本地沙箱分别读取物化网页和 DeepSearch 来源路径并生成文件。OpenSpec 严格校验和 `git diff --check` 通过。
- 独立端口 8092/18082 的真实 Agent Run `0ae61215-8d04-4f62-a996-87ffd73482fb`：`web_fetch` 来源 ID `1f12ea12c68e440990be9d1666f73ca3` 进入 `code_execution`，输出 Artifact `3800e27e-9a8b-4767-a830-b6bf63319ce6` 下载 HTTP 200；Live 19 事件与 Replay 均包含抓取、执行和文件。
- 真实 Agent Run `38fb5ef7-60a6-4688-a4d5-4a4d7adf46c0`：Agent 依次调用 `web_fetch`、`artifact_read(limit=300)`、`code_interpreter`。网页来源 ID `5c32d22c04644f7c995f63eb10876d74` 经 3B 实际读取，报告正文计算 156 字符；3B 自身成功登记 Markdown Artifact `2c0f364e-89fe-4bbe-b1d0-b16f09574474`，下载 HTTP 200。Live 27 事件、Replay 和工具账本均包含三步与报告，未使用 3A 回退。
- 真实 Agent Run `424230a9-5287-401e-997d-45384223bcc9`：`deep_search_tool` 以 quick 预算返回 4 条来源候选并交付 `research_source_package` Artifact `c34934194e7343f995f5d415bc6a18f2`。Agent 从 observation 取得该 ID，用 `code_execution` 读取 `inputs/artifacts/<ID>-deepsearch-source-package.md` 并计算 8,959 字符；输出 Artifact `885647a6-d7ac-4d24-b98f-99402372eab4` 下载 HTTP 200。Live 26 事件和 Replay 均包含研究、代码分析与文件，Run 为 `COMPLETED`。
- 验收用独立进程已停止；既有 8091/18081 服务未停。打包时默认 jar 被既有 Java 进程占用，随后用独立输出名成功生成 157 MB 可运行 jar，并恢复默认目标 jar；POM 未留下改动。

## 本阶段尚未完成及完成条件

- 本阶段实施任务已全部完成，用户代码审核与最终验收、提交、推送、OpenSpec 归档尚未进行。报告的 Markdown Reader 预览未在本次独立服务上单独检查；已验证下载 200 和 Live/Replay 文件投影。

## 执行中发现但不属于本阶段解决范围的问题

- 既有 `/api/v1/admin/ledger/run-view` 在本机仍返回 HTTP 500（Spring 参数绑定问题）；正式 Runtime Replay 正常。多 Provider 与平台原生搜索属于 4A/4B，未在 3C 实现。

## 已修复且不应重复挂账的中间故障

- 首次网页分析 Run `fd17ed84-4928-4d6a-bda5-ec2f784e852f` 的十步耗尽已在 3B 跟进变更 `clarify-code-interpreter-artifact-handoff` 中定位和修正任务交接：内部分析已读取正文并写报告，最终输出 Artifact ID 却被错误下放为内部完成条件。修正后同类委托的真实模型本地沙箱复测在 3 步成功写报告并收口，Java 登记/撤回 ID 有定向测试；本轮未做新的完整 Agent Run，因此用户最终验收仍待确认。详见 3B 交接新节。
- 首次 Maven 定向命令漏设 `-DskipTests=false`，只编译未执行测试；随后显式启用并得到上述 Java 用例结果。初次 Python 命令误用 Anaconda 缺依赖解释器；改用项目 `.venv` 后通过。
- 新增的“存储不可读”测试曾给无受检异常声明的 mock 方法注入 `IOException`，Mockito 在业务调用前报错；改用运行时异常后通过。默认 jar 打包占用问题已用独立输出名完成构建并恢复目标 jar，不是源码编译失败。

## 部署与回退

无需数据库迁移或新增密钥。沿用 3A/3B 的 Java/Python 材料桥令牌、同一会话工作区、Content Store 与沙箱配置；3B 仍需现有显式开关。关闭 3A/3B 的 Java 工具开关即可停止新分析调用，既有来源和产物仍由原 Ledger/Content Store 管理。真实联调后，新增的测试进程已清理，原有服务保持原状。
