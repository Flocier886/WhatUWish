## ADDED Requirements

### Requirement: 图片 Artifact 预览合同
系统 SHALL 为符合白名单图片 MIME 的可交付 Artifact 发布精确的预览 descriptor：`kind=image`、`schemaVersion=v1`。metadata、Live Artifact Created、最终 fileList 与 History Replay MUST 使用同一 descriptor 与 capability 规则；未知 kind、未知版本、访问状态不可用或不匹配的图片 Artifact MUST fail closed。

#### Scenario: 生成 PNG 发布图片预览能力
- **WHEN** Image Rich Tool 成功生成并登记一个可访问的 `image/png` output Artifact
- **THEN** Artifact 公开投影 MUST 包含 `image/v1` descriptor、previewSupported 与 downloadSupported，并不得包含内部存储字段

#### Scenario: 未声明或不支持图片格式时安全降级
- **WHEN** 图片 Artifact 缺少受支持 descriptor、MIME 不在受控白名单或文件当前不可访问
- **THEN** 系统 MUST 不提供图片预览能力，前端 MUST 仅展示受控文件身份和仍允许的 capability

### Requirement: 受控图片内容访问
系统 SHALL 在现有 `runId + artifactId` 文件服务身份和授权链上提供图片 preview 与 download。图片 preview MUST 返回受控二进制 HTTP 响应，不得转为 JSON、SSE 或 Base64 文本；download MUST 继续以流式响应传输。每次 preview/download 动作 MUST 重新执行 Artifact 归属、可交付状态、授权和物理存储检查。

#### Scenario: 用户预览图片 Artifact
- **WHEN** 用户通过公开文件 API 请求自己当前可访问图片 Artifact 的 preview
- **THEN** 服务 MUST 返回对应图片 MIME 的二进制内容，并且响应正文外的公开 JSON/事件中不含图片字节、路径或 locator

#### Scenario: 软删除图片的预览请求
- **WHEN** 用户请求已软删除或物理不可用的图片 Artifact preview
- **THEN** 服务 MUST 返回既有受控不可访问状态，且不得返回缓存图片、底层异常、存储 key 或路径

### Requirement: 通用图片 Renderer
前端 SHALL 仅根据 `image/v1` descriptor 从 Artifact Renderer Registry 选择图片 Renderer。Renderer MUST 通过受控 Artifact Content API 请求 Blob，创建临时 Object URL 展示图片，并在关闭 Reader、切换 Artifact、请求失败或组件卸载时释放该 URL。前端不得根据 toolName、文件名、MIME、上游 URL 或动态 JSON 猜测图片 Renderer。

#### Scenario: 在运行工作台打开图片
- **WHEN** 用户从 Live、最终交付区或 History Replay 的同一图片 Artifact 文件卡打开预览
- **THEN** 前端 MUST 通过 `runId + artifactId` 获取临时图片内容并使用 `image/v1` Renderer 展示，下载入口 MUST 仍复用受控 download API

#### Scenario: 未知 Renderer 版本
- **WHEN** Artifact descriptor 的 kind 或 schemaVersion 未在前端 Registry 注册
- **THEN** 前端 MUST 不请求或保留图片正文，不得将图片 URL 写入状态，并显示受控的不可预览降级
