## ADDED Requirements

### Requirement: 文件内容读取必须通过存储无关 Port
系统 SHALL 定义由领域拥有的 Artifact 内容存储 Port，供 Artifact Content Access Service 在完成访问决策后读取内容元数据、预览片段或下载流。HTTP Controller、Runtime Event、Replay DTO、前端状态和工具专属投影 MUST 不直接读取本地 Artifact 路径、`storageKey`、`storageRef` 或对象存储 key。

#### Scenario: 文件服务读取本地 Artifact 内容
- **WHEN** Artifact Content Access Service 已对某 Artifact 作出允许访问决定
- **THEN** 服务仅向存储 Port 传递内部内容定位信息并通过该 Port 获取内容，调用方和前端均不获得该定位信息

### Requirement: 本地存储 Adapter 必须受根目录与失败边界保护
首个本地内容存储 Adapter SHALL 仅从配置的 Artifact 根目录读取文件，并 MUST 验证规范化后的解析路径仍位于该根目录内。Adapter MUST 将路径逃逸、文件不存在、不可读和预览超限转换为受控存储结果，而非将异常或路径文本传播到 API。

#### Scenario: 内部定位信息尝试越过 Artifact 根目录
- **WHEN** 某个内部 Locator 解析后的路径不位于配置的 Artifact 根目录中
- **THEN** 本地 Adapter 拒绝读取并向 Access Service 返回受控不可用结果

#### Scenario: 本地文件正常下载
- **WHEN** 内部 Locator 解析到 Artifact 根目录中的可读文件
- **THEN** 本地 Adapter 返回可流式读取的内容而不将整个文件强制加载到内存

### Requirement: 存储实现替换不得改变用户访问合同
系统 SHALL 使本地存储与未来 OSS / S3 / MinIO 存储均通过同一个内容存储 Port 提供能力。替换或新增对象存储 Adapter MUST 不要求改变 Artifact Content Access API 路由、交付文件 DTO、Runtime Event / Replay 协议或前端调用方式。

#### Scenario: 对象存储 Adapter 替代本地 Adapter
- **WHEN** 部署将内容存储实现从本地 Adapter 切换为符合 Port 的对象存储 Adapter
- **THEN** 同一 `runId + artifactId` 的 metadata、预览和下载请求保持相同的业务状态和前端协议
