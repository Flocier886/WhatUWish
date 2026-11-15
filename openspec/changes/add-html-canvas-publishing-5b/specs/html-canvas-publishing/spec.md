## ADDED Requirements

### Requirement: HTML 画布指南与发布
系统 SHALL 提供 `get_html_canvas_guide` 和 `canvas_publish`；前者返回完整的按需创作指南，后者只发布当前会话工作区中已有的 HTML 文件。

#### Scenario: 发布已有页面
- **WHEN** Agent 已在 `outputs/` 写入 HTML，并调用 `canvas_publish` 传入 `html_path`、标题和打开预览选项
- **THEN** 系统返回稳定 Artifact ID、文件名、预览和下载能力，并在用户界面显示可打开的画布入口

#### Scenario: 不存在或越界的页面
- **WHEN** `html_path` 不存在、指向输入目录、非 HTML 文件或越过当前会话工作区
- **THEN** 发布失败，不登记 Artifact，也不出现成功的画布预览

### Requirement: 一次发布与原字节交付
系统 MUST 对同一 Run 内路径和内容的重复发布保持幂等，下载 SHALL 保留工作区 HTML 原始字节。

#### Scenario: 重复发布
- **WHEN** 同一 Run 再次发布未改变的 HTML 文件
- **THEN** 返回同一 Artifact ID，且没有重复的底层文件对象

#### Scenario: 预览与下载
- **WHEN** 用户打开已发布画布
- **THEN** HTML 在隔离 Reader 中显示，下载接口返回原始 HTML 字节

### Requirement: Live 和 Replay 一致
系统 SHALL 从后端持久化事实投影画布展示，保留 `open_in_panel` 的选择。

#### Scenario: 历史回放
- **WHEN** 用户重新打开发布页面的 Run
- **THEN** 画布标题、Artifact 身份、打开预览入口和下载入口与完成时一致
