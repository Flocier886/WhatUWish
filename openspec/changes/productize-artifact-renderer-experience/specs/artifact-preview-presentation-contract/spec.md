## ADDED Requirements

### Requirement: Artifact 交付投影必须声明版本化预览描述
系统 SHALL 由后端在受控 Artifact 交付投影中提供可选的预览描述，预览描述 MUST 只包含内容形态 `kind` 和合同版本 `schemaVersion`。系统 MUST 使用普通 Java 类表达该描述，不得使用 Java `record`，且不得在描述中包含正文、URL、存储引用或工具专属动态数据。

#### Scenario: 可预览 Markdown Artifact
- **WHEN** 一个可访问 Markdown Artifact 满足在线预览格式和大小预算
- **THEN** metadata、Live、最终 `fileList` 和 History Replay 投影声明 `preview.kind=markdown`、`preview.schemaVersion=v1` 且 `previewSupported=true`

#### Scenario: 不支持在线预览的文件
- **WHEN** 一个可下载 Artifact 的内容形态没有已发布的预览合同
- **THEN** 交付投影不提供预览描述并声明 `previewSupported=false`，同时保留独立的下载能力

### Requirement: 预览能力必须由单一后端策略计算
系统 SHALL 使用同一 Artifact 预览策略根据访问状态、规范化 MIME、受控文件名后缀、已知大小和预览预算生成预览描述与 capability。Live、最终 `fileList`、History Replay 和 metadata MUST 不得各自维护不同的格式白名单或预算规则。

#### Scenario: 账本中的 Markdown 超过预览上限
- **WHEN** Artifact 的已知大小超过 Markdown 预览字节预算
- **THEN** Live、最终 `fileList` 和 Replay 均不声明在线预览能力，且前端仍可在下载能力允许时下载文件

#### Scenario: metadata 发现实际大小超限
- **WHEN** 历史投影基于旧账本事实曾声明预览能力，但 metadata 动作检查到物理内容已经超过预算
- **THEN** metadata 和 preview 动作以当前物理检查为准返回受控不可预览结果，且不读取或下发超限正文

#### Scenario: Artifact 已软删除
- **WHEN** History Replay 投影一个已经软删除的 Artifact 历史事实
- **THEN** Replay 保留文件身份，但访问状态不可用、预览描述为空且预览和下载 capability 均关闭

### Requirement: 用户动作时必须重新执行内容访问决策
预览描述和 capability SHALL 只表示投影时的受控能力快照，不得成为永久授权或内容存在证明。每次 preview 或 download 请求 MUST 继续通过 Artifact Content Access Service 重新校验 Artifact、Run 归属、访问主体和 Store 状态。

#### Scenario: 文件在页面展示后失效
- **WHEN** 文件卡已经显示可预览，但用户操作前物理文件缺失、Artifact 被删除或授权被拒绝
- **THEN** 文件服务返回对应的受控 403、404 或 409 结果，且响应不泄露底层异常或物理路径

### Requirement: 预览合同扩展必须保持安全兼容
Artifact Runtime Event v1 SHALL 通过可选字段承载预览描述。新客户端 MUST 对缺少描述、未知 `kind` 或未知 `schemaVersion` 的数据安全降级，不得依据 MIME、扩展名、工具名、Rich presentation 或动态 JSON 猜测 Renderer。

#### Scenario: 回放旧 Artifact 事件
- **WHEN** 客户端收到只有旧 capability 而没有版本化预览描述的 Artifact 数据
- **THEN** 客户端显示通用文件身份和明确允许的下载操作，但不请求或渲染在线预览

#### Scenario: 收到未来预览合同版本
- **WHEN** 客户端收到已知 kind 但未注册 schemaVersion 的预览描述
- **THEN** 客户端显示不支持在线预览的受控状态并保留独立下载能力，不输出原始 payload

### Requirement: 预览描述必须经过嵌套白名单清洗
前端 SHALL 独立校验 Artifact 预览描述，只允许受控的 `kind` 与 `schemaVersion` 字符串进入 Runtime 状态。清洗逻辑 MUST 丢弃正文、路径、URL、存储字段和其他未知嵌套字段。

#### Scenario: 预览描述携带不安全字段
- **WHEN** Artifact payload 的 preview 对象额外包含 `content`、`previewUrl`、`storageRef` 或任意路径字段
- **THEN** 前端清洗后状态和界面均不包含这些字段，Renderer 也不能访问这些值
