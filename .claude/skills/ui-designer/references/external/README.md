# 已搬入的外部设计方法包

> 只收**能直接用**的部分；不合适的仓库不安装、不引用。
> 来源、许可、上游 commit 都随文件保留，避免以后不知道出处。

## 1. 来源

| 目录 | 上游 | 上游 commit | 许可 |
| --- | --- | --- | --- |
| `uizze/` | https://github.com/uizze/uizze | `fc401e9e654cbafe427b0c98142fc8bccd0c4e7e` | `ui-design` 包为 Apache-2.0；根仓库文本为 MIT；见 `uizze/LICENSE-Apache-2.0.txt`、`uizze/NOTICE`、`uizze/LICENSE-MIT-root.txt` |
| `ui-ux-pro-max/` | https://github.com/nextlevelbuilder/ui-ux-pro-max-skill | `8dcc92c1970fa40d204dcdcce42bda9862371501` | MIT；见 `ui-ux-pro-max/LICENSE.txt` |

拉取日期：2026-11-30。文件内容未改写；仅调整了许可文件名以便识别。

## 2. 怎么用

### 2.1 uizze 产品/仪表盘 playbook

| 场景 | 读取 |
| --- | --- |
| 新屏幕 / 重设计 | `uizze/new-work.md` |
| 产品界面 / 仪表盘 | `uizze/operate.md` |
| 打磨现有界面 | `uizze/polish.md` |
| 审计已实现界面 | `uizze/audit.md` |
| 简化 | `uizze/distill.md` |
| 工艺底线（层级、排版、间距、颜色、状态） | `uizze/craft.md` |
| 证据/引用政策 | `uizze/reference-policy.md` |
| 评分方法参考 | `uizze/benchmark-methodology.md`、`uizze/rubric-example.json` |

### 2.2 ui-ux-pro-max 检查清单与状态/token 方法

| 用途 | 读取 |
| --- | --- |
| 141 条 UX 规则 | `ui-ux-pro-max/quick-reference.md` |
| 交付前检查清单 | `ui-ux-pro-max/pro-rules.md` |
| 组件状态与变体 | `ui-ux-pro-max/states-and-variants.md` |
| 基础组件规格示例 | `ui-ux-pro-max/component-specs.md` |
| 语义 token | `ui-ux-pro-max/semantic-tokens.md` |
| token 分层 | `ui-ux-pro-max/token-architecture.md` |

## 3. 使用规则（必须遵守）

1. **只借方法，不借品牌和数值**：外部文件里的 `blue-500`、40px 控件、灰阶体系等只是示例；必须映射到 `whatuwish-design-system.md` 与 `frontend/src/styles/theme.css` 的 token。
2. **冲突时以本项目为准**：产品北极星、暖纸白/墨蓝方向、六态要求、`docs/design/design-rubric.md` 优先于任何外部建议。
3. **不接付费服务**：uizze 的 MCP/80 万屏幕库不需要；不因缺少它阻塞设计。
4. **不复制第三方品牌/截图**：参考结构与交互，不搬别人的品牌、文案、图片。
5. **不整套安装**：这些是参考包，不是第二个设计角色；设计规格、方向门、独立评分仍按 `ui-designer` skill 执行。

## 4. 未搬入的内容

- `taste-skill`：官网/落地页导向，一屏一 section、摄影/hero/shader 的规则不适合工作台；不安装。
- `shadcn/ui`：React 组件库，不是设计方法；我们已用 Radix + 自有 token，不引入第二套组件风格。
- uizze 的付费 MCP、`ui-radar`、`image-to-ui`、`uizze-ui` 营销包装：与当前任务无关，不搬。
