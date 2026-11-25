# 前端合同级评测边界

> 日期：2026-11-22。定位：说明当前评测集能覆盖哪些前端相关合同、哪些仍需要 Playwright/真实浏览器，以及为什么不把像素 diff 当硬门禁。

## 1. 分工

- 后端拥有 Ledger、Runtime Event、Replay、Artifact metadata/preview/download 等权威合同。
- 前端只消费稳定 API / SSE，不直接读取数据库、Artifact storage 或 `storageKey`。
- 评测窗口可以验证后端展示投影合同；前端 DOM、交互和视觉需要 Playwright，不能靠 HTTP 断言冒充。

## 2. 已被合同级用例覆盖

| 前端可见合同 | 现有用例 | 验证内容 |
|---|---|---|
| Artifact 元数据、预览、下载 | `smoke.artifact-metadata-download` | MIME、`markdown/v1` 预览、下载能力 |
| 预览合同在 Live/Replay 中一致可见 | `smoke.artifact-preview-contract` | `markdown/v1`、下载、Replay Artifact 可见性、Ledger 事实完整 |
| 不可预览 MIME 的降级 | `smoke.artifact-json-no-preview` | JSON 可下载但不返回 `preview.kind` |
| 混合 MIME 产物 | `smoke.artifact-mixed-delivery` | Markdown 有预览、JSON 无预览、两者可下载 |
| 多产物交付 | `smoke.artifact-multi-delivery` | 同一 Run 交付两个 Markdown 产物 |
| Live/Replay 展示时间线 | `smoke.live-replay-equivalence` | 可回放事件身份和顺序 |
| Artifact 在 Live/Replay 的可见性 | `smoke.workspace-artifact-delivery` | 事件顺序、payload、Artifact 可见性；顺序问题为 `expected-fail` |
| 字段泄漏边界 | `smoke.no-field-leak` | `storageKey`/`storageRef`/`chunk_id` 不进入模型可见内容 |
| 工作区文件卡片来源 | `smoke.workspace-write-read`、`smoke.workspace-multi-file` | 文件名、内容回读和交付路径 |

## 3. 仍需要 Playwright / 真实浏览器

- Artifact 消息卡片的层级、错误态、空态、重试入口和可访问性。
- Reader 的长文排版、滚动、目录、代码块、表格和移动端视口。
- 下载按钮的真实浏览器行为、文件名、失败提示和软删除降级。
- Live 流式过程中卡片出现时机与 Replay 回放时机的一致性。
- 缓存命中率、pause/resume 等尚未实现能力的前端入口。

这些能力需要 `frontend/**` 或产品入口变更，当前不由评测窗口直接修改；先用 `planned`/`advisory` 记录，等前端稳定后再补 Playwright。

## 4. 不建议的做法

- 不把像素 diff 作为默认硬门禁；视觉问题单独标 `advisory`。
- 不通过工具名或 MIME 猜测前端 Renderer；展示合同由后端 `presentation.kind` / `preview.kind` 驱动。
- 不用 HTTP 断言宣称“前端展示通过”；合同通过只代表数据层可消费。

## 5. CI

前端 E2E 的接入顺序见 `docs/eval-ci.md`：先保证离线门禁和 3 条真实 smoke，再在发布前加入 Playwright 桌面/移动端套件。
