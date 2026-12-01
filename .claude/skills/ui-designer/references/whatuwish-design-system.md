# WhatUWish 设计系统现状（2026-11-30）

> 设计规格必须引用这里的 token；需要新增 token 时说明用途、替代方案与影响范围。
> 源文件：`frontend/src/styles/theme.css`、`workbench.css`、`index.css`。

## 1. 颜色 token

| Token | 值 | 用途 |
| --- | --- | --- |
| `--canvas` | `#f5f2eb` | 应用画布（暖纸白） |
| `--canvas-warm` | `#faf8f3` | 欢迎区/浅底 |
| `--sidebar` | `#f0ede5` | 侧栏底色 |
| `--surface` | `#ffffff` | 卡片、输入框、浮层 |
| `--surface-soft` / `--surface-muted` | `#faf8f3` / `#f1ede4` | 次级底、悬停底 |
| `--ink` / `--ink-soft` / `--muted` / `--muted-soft` | `#1c1a17` / `#46413a` / `#7a736a` / `#a29a8f` | 文本四档 |
| `--line` / `--line-strong` | `#e4ded2` / `#d3cbbc` | 分隔线与边框 |
| `--accent` / `--accent-soft` | `#2f5d8a` / `#eaf1f6` | 唯一强调色（墨蓝） |
| `--teal` / `--green` / `--red` / `--amber`（各含 soft） | — | 状态语义色，只用于状态，不做装饰 |

规则：

- 不引入第二个强调色；强调色只用于主操作、选中、链接、焦点。
- 状态不能只靠颜色表达，必须有文字或图标。
- 现有 token 缺 `--focus`、`--overlay`、`--danger-strong`、`--warning-soft`、`--info`；需要时先登记为设计系统变更，不在组件里写死十六进制。

## 2. 字号与行高

| Token | 值 | 用途 |
| --- | --- | --- |
| `--text-xs` | 12px | 元信息、时间、计数 |
| `--text-sm` | 13px | 次要正文、表单提示 |
| `--text-base` | 14px | 正文 |
| `--text-lg` | 16px | 区块标题 |
| `--text-xl` | 20px | 页面标题（24px 由页面类定义，属缺口） |

- 正文行高 1.5–1.65；中文行长建议 28–40 字。
- 字重只用 400/500/600；不用 700 以上制造层级。

## 3. 圆角、阴影、布局

| Token | 值 | 用途 |
| --- | --- | --- |
| `--radius-xs` / `--radius` / `--radius-lg` / `--radius-xl` | 6 / 10 / 14 / 20px | 控件 / 按钮卡片 / 输入框 / 大容器 |
| `--shadow-card` | `0 1px 2px rgba(28,26,23,.05)` | 静置卡片 |
| `--shadow-soft` | `0 12px 32px rgba(28,26,23,.10)` | 浮层 |
| `--shadow-input` | `0 8px 24px rgba(28,26,23,.08)` | 输入区 |
| `--rail-width` / `--rail-collapsed` | 256 / 56px | 侧栏 |
| `--topbar-height` | 56px | 顶栏 |
| `--content-width` | 760px | 主列 |
| `--inspector-width` | 480px | 检查器 |

规则：

- 圆角按层级使用，不允许所有元素同一个大圆角。
- 阴影只用于浮层与输入区；静置卡片用 `--shadow-card` 或边框，不堆阴影。
- 间距用 4 的倍数；页面 24/32，区块 16，行 8/10。

## 4. 现有组件与类

- 外壳/侧栏：`.wb-app`、`.wb-session`、`.wb-new`、`.wb-icon-button`、`.wb-topbar`。
- 输入区：`.wb-composer`、`.wb-chip`、`.wb-send`、`.agent-picker`。
- 对话：`.conversation-*`、`.wb-inline-alert`、`.return-latest-button`。
- 路由状态：`.wb-route-state`、`.wb-route-button`。
- 检查器：`RuntimeWorkspace`、`InspectorTabs` 及 `features/runtime-workspace/**`。

**缺口**：没有 `components/ui/` 基础组件层；按钮/输入/弹层多为类名变体。新增组件必须：

1. 先查是否已有同类类名/组件；
2. 能复用就复用；
3. 不能复用时给出 anatomy、变体、状态、键盘、ARIA、窄屏规格，并登记为设计系统候选。

## 5. 已知视觉债

- 无暗色/高对比模式；变量结构预留，不实现。
- 页面标题 24px、正文行高未 token 化。
- 移动端建议 chip 密度、检查器入口曾依赖 CSS 隐藏（Wave 1 已修检查器 URL，仍需视觉验收）。
- genui 区域有独立 `--chat-*` 映射，避免与主系统脱节。
- 视觉回归基线未建立（Wave 2.5 任务 2.5-E）。
