## 1. 受控读取边界

- [x] 1.1 实现基于 Artifact Ledger 的单文件读取授权与私有 locator 解析，覆盖同 Session、可见性、角色、删除、文本类型、大小和 locator 校验。
- [x] 1.2 实现普通 `artifact_read` Java Tool Adapter，仅接受公开读取参数，私下调用 Python 并清洗 LLM 可见结果。
- [x] 1.3 将工具装配切换至受控 Adapter，并将导出 schema 收口为 `artifactId`、`offset`、`limit`。

## 2. Python 私有读取合同

- [x] 2.1 调整 Python `artifact_read`，仅接受 Java 注入的完整私有定位信息，保留范围读取与 UTF-8 边界能力。
- [x] 2.2 清理 Python `artifact_read` 的 observation、structured output 和失败信息，确保不回显 locator 或路径。
- [x] 2.3 迁移既有 Python 单测，覆盖私有调用、分页、无 locator 泄露和非法直接参数拒绝。

## 3. Java 定向回归

- [x] 3.1 增加 Resolver / Adapter 定向测试，覆盖 Local、S3、越权、软删除、非文本和 locator 注入拒绝。
- [x] 3.2 增加工具装配与 LLM schema/observation 回归，确保 `artifact_read` 不再作为裸 Python Tool 透传。

## 4. 验证与交接

- [ ] 4.1 运行已有本地 Python 定向测试及不下载依赖的 Java 定向测试，记录结果。
- [x] 4.2 使用 OpenSpec 严格校验、`git diff --check` 和静态 locator 泄露审计，更新本变更的验证状态。
- [ ] 4.3 由用户通过 IDEA 正常启动并验收自然任务：DeepSearch 来源材料 -> Report，确认不再重复复制 locator 或反复读取同一片段。
