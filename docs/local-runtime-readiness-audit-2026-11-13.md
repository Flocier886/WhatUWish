# 本机运行能力配置核查（2026-11-13）

本记录针对当前单用户 `dev` 环境的启动前提。它核对配置与代表性入口，不代替用户产品验收，也不代表所有外部站点持续可用。

## 已验证的完成事实

- Java `dev` 从仓库根目录和 `ai-agent-station-study-app/` 目录启动的备用实例均为 `UP`，均实际读到 Java 私密配置中的材料桥令牌和 Kernel 开关/Key。Java 私密文件位于 `ai-agent-station-study-app/config/application.local.yml`，Python 私密文件位于 `ai-agent-station-study-tools-python/config/application.local.yaml`；两者均被 Git 忽略，前者未打入 JAR，材料桥令牌值一致。Java 不再导入 Python 私密配置。
- 新 Python 备用进程在不设材料桥环境变量时，真实 HTTP 请求对无令牌返回 403，对本机 YAML 的正确令牌通过认证并进入参数校验（422）。
- Python 本机配置已启用 `code-execution.enabled`，后端为 E2B；模板和 Key 均可解析。Java `dev` 已开放 `code_execution`、Bash 与桌面。Python 代码执行、Bash、材料桥、桌面及配置定向回归 61 项通过；Java 多模块打包通过。
- 当前前端、Java、Python 三端口可用；MySQL、MinIO、Postgres、Redis、RabbitMQ、Rerank 的配置目标端口可达。Java/Python Artifact S3 endpoint 一致。Python 的 GPT/Exa/Tavily/Brave 搜索配置、DeepSearch、Report 和图片模型配置均可解析；定制 OpenCLI 入口文件与 Node 存在，宿主 `twitter`、`rdt` 命令可解析，本机 Browser Relay 查询为已连接。

## 属于本次核查但尚未完成的验证

- 用户当前在 IntelliJ 启动的 Java `8091` 和 Python `18081` 进程是在上述改动前启动的。需分别重启，才能加载新 Java 私密配置、Python 令牌读取逻辑与代码执行开关；前端无需重启。重启后用真实 Agent 做一次 `document_generate` 和一次 `code_execution`/Bash 小任务，并检查 Artifact 预览/下载及 Live/Replay。本轮只验证了备用进程的配置加载、Python HTTP 认证与定向测试，不能宣称用户当前进程已通过新的端到端调用。
- `web_search` 的 Java 请求超时从固定 15 秒改为可配置的默认 120 秒，已编译和打包；尚未用新 Java 进程复现一次慢来源后的完整失败切换。外部来源响应时间和搜索结果真实性仍须按具体任务核验。

## 发现但不属于本次配置修复的范围

- `image_ocr` 工具已存在，但当前 `material-ocr.type` 为空，未配置 VLM/DeepSeek OCR 模型；调用时会明确返回不可用。普通 PDF/Word/Excel 读取不依赖该 OCR 后端。需要识别扫描图时，须另行提供受支持 OCR 服务配置。
- `code_interpreter` 是此前明确约定默认不向主 Agent 开放的多步工具；Java 与 Python 两端都需要显式启用后才可使用，不随 `code_execution` 自动开启。
- Kernel 云端网站登录、Reddit 部分接口 403、部分 OpenCLI 站点命令和 V2EX 代理属于 4C 已记录的外部状态与来源限制；不属于三端启动的遗漏配置。GenUI 脚本 3D 的外部包源与 PDF/DOCX 导出的交互边界见 5C 交接。

## 已修复且不应重复挂账的中间故障

- 2026-11-13 Run `742a31bc-6cee-41b2-a003-3f8caf2901ce` 的 Bash、`code_execution` 因 Java 材料桥令牌缺失而在请求前失败；现两端分别由自己的本机文件提供相同令牌，不要求开发者每次设置进程环境变量。
- Python 的 `AI_AGENT_CODE_EXECUTION_ENABLED` 曾是唯一开关，导致 Java 已开放工具时 Python 仍可能拒绝；现支持 Python `code-execution.enabled`，环境变量仍可明确覆盖。
- 4C 旧实现让 Java 依赖 Python 私密配置中的 Kernel Key；现已迁至 Java 私密文件，并验证两种工作目录的启动方式。
- 普通 `web_search` 在上述 Run 第一步达到 Java 固定 15 秒请求超时；现配置独立搜索请求预算 120 秒，避免单个慢来源抢先于多来源失败切换终止调用。
