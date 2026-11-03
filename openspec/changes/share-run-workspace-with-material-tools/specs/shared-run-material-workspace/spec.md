## ADDED Requirements

### Requirement: 材料工具直接使用当前 Run 工作区
系统 SHALL 将 Java 已物化的当前 Run 工作区提供给受认证的 Python 材料服务；材料调用 MUST 只传路径与参数，不传原始文件字节。

#### Scenario: 连续读取同一个输入
- **WHEN** Agent 在同一 Run 中多次调用材料工具读取已选输入文件
- **THEN** Python 每次从同一工作区路径读取，HTTP 请求不重复携带文件内容

#### Scenario: 工作区不可共享
- **WHEN** Python 无法读取 Java 提供的工作区根目录
- **THEN** 材料工具返回明确失败，不以第二临时目录或字节桥假装成功

### Requirement: 材料输出留在工作区并正式登记
系统 SHALL 让材料工具把生成文件写入当前 Run 的 `outputs/`，并由 Java 将本次生成文件登记为现有 output Artifact。

#### Scenario: 后续工具使用生成文件
- **WHEN** 材料工具生成文件后，Agent 在同一 Run 中按返回的相对路径调用另一个材料或工作区工具
- **THEN** 后续工具读取同一份工作区文件，不需要重新从 Artifact Store 下载

#### Scenario: 产物交付与清理
- **WHEN** 生成文件已成功登记且 Run 结束
- **THEN** 工作区按现有规则清理，而正式 Artifact 仍可通过既有交付接口访问

#### Scenario: 只读调用不重复登记
- **WHEN** 一个材料工具调用没有新增或修改工作区输出
- **THEN** 响应不重复声明此前调用生成的文件
