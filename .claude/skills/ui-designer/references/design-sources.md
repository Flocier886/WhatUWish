# 外部设计资料调研结论（2026-11-30）

> 用户提供的四个仓库，已读 `SKILL.md`、playbook 与评分表，不是只看 README。
> 结论用于本 skill：**采用方法与评分结构，不采用会覆盖 WhatUWish 已冻结视觉方向的生成器或模板。**

---

## 1. 结论表

| 仓库 | 本质 | 结论 | 已搬入 | 不采用 |
| --- | --- | --- | --- | --- |
| `nextlevelbuilder/ui-ux-pro-max-skill` | 设计知识库 + 搜索脚本 + 设计系统生成器 | **部分采用** | `references/external/ui-ux-pro-max/`：141 条 UX 规则、交付前检查、组件状态/变体、语义 token、token 分层 | 整套插件、`--design-system` 生成器、80 种风格/字体/配色推荐、Python 搜索脚本 |
| `leonxlnx/taste-skill` | 公司官网/落地页设计 skill | **拒绝** | 无 | 一屏一 section、大量摄影、shader/hero、Node gate、Stop hook |
| `uizze/uizze` | 产品/仪表盘 playbook + UI 评分基准 | **采用并搬入** | `references/external/uizze/`：`operate`/`new-work`/`craft`/`audit`/`polish`/`distill` playbook、评分方法、许可与 NOTICE | 付费 MCP、80 万屏幕库、营销包装、`ui-radar`/`image-to-ui`/`uizze-ui` 包装 |
| `shadcn-ui/ui` | React 组件库 | **不是设计 skill** | 无 | 不作为设计方法、不引入组件风格 |

搬入位置、上游 commit、许可与读取映射：`references/external/README.md`。

---

## 2. 为什么这样取舍

### 2.1 ui-ux-pro-max

有价值的是“检查什么”，不是“替你决定风格”。它的生成器会按产品类型重新推荐配色、字体与风格，和 WhatUWish 已冻结的暖纸白 + 墨蓝体系冲突；它的具体数值（蓝色焦点环、40px 控件、通用灰阶）也不是我们的 token。

使用方式：

- 已把 **UX 规则、状态优先级、token 分层方法** 的 reference 文件复制到 `references/external/ui-ux-pro-max/`，保留 MIT 许可。
- 不安装插件、不跑生成器、不把 `MASTER.md` 作为本项目设计源。
- 具体数值（blue-500、40px 控件等）必须映射到 WhatUWish token。

### 2.2 taste-skill

它的目标页面是 figma.com / x.ai 这类公司官网：一屏一个 section、真实摄影、hero 入场、shader、12–20 张照片。这些规则放在密集的 Agent 工作台里会破坏信息密度、侧栏、检查器和长任务状态。

它的 `Stop` hook 还会在每次结束时跑落地页专用 gate，对多窗口共享工作树是干扰。**不安装。**

### 2.3 uizze

它的 skill 本体很薄，但有两点适合我们：

1. 产品/仪表盘 playbook 的原则正确：产品 UI 应该消失到任务里；用间距和对齐分组，不靠加卡片；覆盖 loading/empty/error/success/disabled/recovery；用真实内容渲染检查。
2. 评分基准方法可复用：同一 brief、同一 starter、1440×900 与 390×844、二值评分、每项证据、两个独立评审者、权重计算。

它的付费 MCP 与屏幕库不是必需；我们用自己的 master 参考、真实产品截图和项目页面作为证据。

许可：`ui-design` package 为 Apache-2.0，根仓库 Uizze-authored code/text 为 MIT；已把 playbook 原文复制到 `references/external/uizze/`，并保留 `LICENSE-Apache-2.0.txt`、`LICENSE-MIT-root.txt`、`NOTICE`、`MANIFEST.json`。本项目自己的规格模板、评分表与 token 仍是改写/原创，不复制其品牌资产。

### 2.4 shadcn/ui

它是组件代码库，不是设计方法。我们已经在用 Radix + Tailwind + 自有 `theme.css`，引入 shadcn 会多一套组件风格。只在需要查 dialog/menu/focus 的可访问性行为时参考。

---

## 3. 使用边界

- 任何外部资料都**不能覆盖**：产品北极星、已冻结的暖纸白/墨蓝方向、既有 token、六态要求、用户旅程。
- 外部资料只用于：检查清单、状态方法、评分结构、可访问性细节。
- 新增外部资料时，先在本文件登记：来源、许可、采用部分、拒绝部分、理由。
- 不允许把一个仓库的整套模板直接变成产品样式；必须经过 WhatUWish 的设计规格与截图迭代。

---

## 4. 重新评估条件

出现以下情况时重新看这些资料，而不是默认永久有效：

- WhatUWish 要做营销页/官网（taste-skill 可能重新相关）；
- 设计系统 v0.2 完成后需要扩充组件规格（ui-ux-pro-max 的 token/状态资料可再用）；
- 需要建立跨产品的设计基准（uizze 的评分方法可扩展）；
- 社区出现专门针对“Agent 工作台/长任务”的设计 skill，而不是通用落地页 skill。
