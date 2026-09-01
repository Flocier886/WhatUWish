## ADDED Requirements

### Requirement: DeepSearch Python 领域代码 SHALL 收口在明确目录
DeepSearch 专属输入、候选、抓取、结果、设置、一次 Writer、Prompt、执行和展示投影 SHALL 位于 `app/deepsearch/`。仅由旧多节点研究流程使用的 `app/research/` 与 `app/deepsearch/nodes/` MUST 被删除；运行时代码 MUST NOT 继续导入这些目录。

#### Scenario: 运行时代码不再依赖旧研究目录
- **WHEN** 完成 DeepSearch 重构后扫描 Python 应用目录
- **THEN** `app/research/` 和 `app/deepsearch/nodes/` 不存在，且没有生产代码导入旧路径

### Requirement: 跨 Rich Tool 公共能力 SHALL 位于运行时公共边界
Pydantic camelCase 基类和受控上游 HTTP 错误摘要等被多个 Rich Tool 使用的能力 SHALL 位于 `app/runtime/`。Report 与 Image Generation MUST 使用该公共边界，而不得依赖名为 `research` 的 DeepSearch 内部模块。

#### Scenario: 非 DeepSearch Rich Tool 保持独立
- **WHEN** 加载 Report 或 Image Generation 的模型与 LLM 客户端
- **THEN** 它们从 `app/runtime/` 获取公共能力，且无需导入 DeepSearch 专属模型、设置或服务

### Requirement: DeepSearch 配置 SHALL 使用独立命名并保持本地兼容
默认配置和本地示例 SHALL 使用 `deepsearch-runtime` 段。配置加载器 MUST 优先读取该段，并在其不存在时兼容读取既有 `research-runtime` 段；调用方不得通过 HTTP 请求覆盖模型连接、搜索预算、抓取预算或密钥。

#### Scenario: 既有本地配置继续可用
- **WHEN** 部署配置仅包含旧 `research-runtime` 段
- **THEN** DeepSearch 设置加载成功且不输出密钥或上游响应正文

#### Scenario: 新配置覆盖旧配置
- **WHEN** 部署配置同时包含 `deepsearch-runtime` 和 `research-runtime`
- **THEN** DeepSearch 使用 `deepsearch-runtime` 的值作为权威配置
