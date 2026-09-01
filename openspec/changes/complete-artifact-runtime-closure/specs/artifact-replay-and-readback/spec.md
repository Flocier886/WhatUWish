## ADDED Requirements

### Requirement: 按需 artifact 读回
系统 SHALL 支持用 artifactKey 或 storageKey 按需定位真实 artifact，并通过存储访问层读取受保护的内容预览。读取结果 MUST 作为工具 observation 提供给 LLM，读取行为本身不得创建新的 artifact 记录。

#### Scenario: 当前运行按 artifactKey 读取
- **WHEN** 后续工具或 LLM 请求当前 registry 中已登记 artifact 的 artifactKey
- **THEN** 系统解析对应 binding，按 storageKey 读取受限预览，并返回包含文件身份和内容摘要的 observation

#### Scenario: 历史 artifact 读取
- **WHEN** 读回请求提供历史 artifact 的 storageKey 或可解析的历史引用
- **THEN** 系统从 artifact ledger 解析真实 artifact 元数据后读取文件，且不依赖已销毁的 AgentContext

#### Scenario: 非法或不可访问引用
- **WHEN** 请求不存在、已删除或无权限访问的 artifactKey/storageKey
- **THEN** 系统返回明确的失败 observation，且不泄露文件内容或物理绝对路径

### Requirement: artifact 结果回放
系统 SHALL 能从最终响应选择协议和 artifact ledger 的真实 artifact 行恢复历史运行的文本总结、文件列表和 artifact 引用。回放不得从普通 tool summary、LLM 文本或 legacy pseudo artifact 推断文件。

#### Scenario: 回放显式选择的产物
- **WHEN** 历史最终文本含有有效 artifactKey 选择段，且 ledger 存在对应的可见 artifact
- **THEN** replay 返回去除选择段的总结文本，以及与选择顺序一致的文件列表和 artifactRefs

#### Scenario: 旧运行没有选择段
- **WHEN** 历史最终文本不存在有效选择段，但 ledger 存在可见 output artifact
- **THEN** replay 仅按受控回退规则恢复这些真实 output artifact，不得引入普通调用摘要

#### Scenario: 已逻辑删除的 artifact
- **WHEN** replay 遇到 `deleted=true` 的 artifact ledger 行
- **THEN** 结果不得将该 artifact 作为可交付文件返回，并保留可诊断的历史引用信息
