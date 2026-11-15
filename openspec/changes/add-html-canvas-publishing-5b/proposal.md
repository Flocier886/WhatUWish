## Why

本站已经能写入和交付 HTML 文件，但 Agent 缺少 master 的 `get_html_canvas_guide` 与 `canvas_publish`：用户要求制作网页或可打印页面时，页面不能自然进入画布预览，也没有明确的发布观察。第 5B 阶段补齐这一交付体验。

## What Changes

- 搬入 master 的 HTML Canvas 创作指南、发布工具参数和主要行为：发布已存在的工作区 HTML，支持标题与是否打开预览。
- 发布时复用本站工作区和 Artifact Ledger；若文件尚未登记，由当前可信 `canvas_publish` 调用登记一次，返回稳定 Artifact ID。原字节下载与隔离预览继续使用现有文件 API。
- Live 与 Replay 显示同一发布结果，用户可打开、关闭预览和下载 HTML；失败时不展示虚假的发布成功。
- 验证页面脚本、样式、响应式布局、越界路径、伪造 HTML、重复发布和历史回放。

## Capabilities

### New Capabilities

- `html-canvas-publishing`: Agent 发布工作区 HTML 为可预览、下载和回放的画布页面，并按需读取完整创作指南。

### Modified Capabilities

无。

## Impact

涉及 Java 工具目录、工作区 Artifact 登记、Runtime Event/Replay 投影、前端会话画布展示和既有 HTML Reader。无新增外部 API Key。GenUI Tree/Patch 和组件导出在 5C 独立实施。
