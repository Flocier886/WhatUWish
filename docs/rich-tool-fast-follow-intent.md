# 后续 Rich Tool 快速接入意向记录

> **记录时间：2026-08-21。**
>
> 本文只用于用户或新 Codex 窗口快速恢复当前讨论结论，不是已经批准的版本范围、完成事实或不可调整的
> 架构决策。真正开始开发时，仍应结合剩余时间、当前工作树状态、模型服务能力和用户当时的明确指令收口。
> 当前 Artifact 对象存储阶段仍以 `docs/artifact-object-storage-runtime-release-handoff.md` 为权威交接；未经
> 用户验收和批准，不因本文自动进入第二个 Rich Tool 开发阶段。

## 1. 用户当前意向

- 简历和项目包装完成后，如果还有时间，优先快速接入 Report 与图片生成 Rich Tool，补足真实业务场景。
- 以隔壁 `D:\JavaStudy\ai-agent-master` 的现有工具为主要参考：先理解完整职责、依赖和调用链，再直接复用
  确有价值且适合当前项目的实现、Prompt 和配置，并适配本项目已经建立的 Rich Runtime 与 Artifact 合同。
- 目标不是再次进行类似首个 DeepSearch 阶段的平台级重构。第一个 Rich Tool 已经承担 Python Rich Runtime、
  Java 接入、通用过程事实、Live / Replay、Artifact、对象存储和 Reader 等基础建设；后续工具应体现这套底座的
  低成本复用价值。
- “快速接入”描述的是开发方法和底座复用，不是交付轻量版或阉割版工具。实际接入仍以达到隔壁 master
  对应工具的主要业务效果、完整融合本项目 Ledger / Rich Runtime / Artifact / Live / Replay 为目标；
  后续功能优化可以迭代，但不能以省时间为由跳过项目已有的正式适配层。
- 参考公开项目或社区实现时，实施前快速核对仓库许可证、文件头和第三方来源；这属于来源与返工风险检查，
  不是要求把已有可用能力重新从零实现。

## 2. 倾向的目标业务范围

### Report

目标不是只生成 Markdown。应结合隔壁 master 的 Report 能力和本项目合同，支持有实际价值的 Markdown、
HTML，以及将 PPT 作为 HTML 幻灯片时的对应模式；具体格式优先级可在启动时根据剩余时间安排，但不能把
“只做 Markdown”预设成最终要求。

```text
task + 显式选择的 inputArtifactIds + outputFileName + outputType
  -> 受控读取并聚合输入 Artifact
  -> 按模型上下文预算截断
  -> 使用对应 Report Prompt 进行流式 LLM 生成
  -> 生成期间由 Rich Runtime 实时展示受控阶段和增量内容
  -> 写入 Markdown / HTML output Artifact
  -> 复用并扩展既有 Artifact Reader、Live、Replay、运行工作台和最终交付区
  -> 向 ReAct 返回摘要、限制和 outputArtifactId
```

Report 的“快速”主要来自直接参考隔壁核心生成逻辑和 Prompt、复用本项目底座，不等于删除 HTML 实时过程、
终态 HTML 预览或正式 Ledger 适配。隔壁所谓 PPT 当前实际为 HTML 幻灯片；是否进一步生成真正 PPTX 属于
额外能力，不应和对齐隔壁现有效果混为一谈。Planner / Writer / Reviewer 多 Agent、章节级重试和引用图谱
也不是隔壁现有 Report 达成主要效果的前提，除非后续报告质量确有需要，不因“完整版”三个字自动加入。

### 图片生成

目标包括 Agent Rich Tool 与独立生图工作台共享同一执行内核，而不是只在 Agent 中返回一个图片文件：

```text
prompt + 可选参考图片 Artifact + 输出参数
  -> 将受控图片内容转换为模型接口需要的输入
  -> 调用图片生成或编辑模型
  -> Rich Runtime 实时展示准备、生成、保存和终态过程
  -> 将结果固化到现有 Artifact Storage
  -> 登记图片 output Artifact
  -> Agent Live / Replay 展示与独立工作台预览、下载、历史查询复用同一事实和文件能力
  -> 返回生成摘要、图片数量、必要参数和 Artifact 引用
```

工作台倾向参考隔壁已有的文生图、图生图、参考图、可选遮罩编辑、批量生成、结果画廊、预览下载和历史分页，
再按本项目视觉与安全合同适配。图片审核 Agent 不是隔壁主要效果的必要条件；图片 Base64 只可作为临时请求
载荷，最终结果必须固化为 Artifact，不能作为 Ledger 或浏览器历史中的权威内容。

## 3. Ledger 与流式合同的当前判断

新增 Rich Tool 时，不应把“通用事实表”和“每个工具都要新建专属表”混为一谈：

| 现有模型 | Report / 图片生成的倾向用法 |
| --- | --- |
| `tool_invocation_ledger` | 继续记录每次工具调用的请求、终态、错误、受控结构结果和 LLM observation。 |
| `runtime_event_ledger` | 继续记录所有 Rich Tool 通用的、追加式且可回放的阶段事实。 |
| `artifact_ledger` | 继续记录 Markdown 报告、生成图片等真实、可寻址产物。 |
| 工具专属业务投影 | 保存格式、批次、输入输出关系、工作台历史和当前/终态状态；不复制通用阶段流或文件正文。 |

隔壁 master 当前采用了每种 Rich Tool 一张 typed output 表的方案：Java 中可见 Report、Data Analysis、
Image Generation 各自的 PO、DAO、Writer 分支和 Replay Projector。Report 保存 `fileType/summary/content`，
图片生成保存 `prompt/mode/summary/size/batchCount/sourceImageCount/maskImageCount/usedFallback` 等字段。
这是隔壁项目的 Ledger 设计，字段和主键不能原样复制，但用户已经明确计划图片工作台和历史能力，因此图片
生成专属执行/批次投影在目标范围内有实际用途。Report 支持多格式、输入产物关系、流式执行状态和终态恢复，
也倾向建立一张较薄的专属执行投影。两者都应继续关联通用 Tool Invocation 和 Artifact，而不是把正文、图片
字节或逐阶段事件重复存进专属表。

现有流式能力也应区分两种数据：

- **稳定阶段流**：例如 `inputs_resolved`、`generation_started`、`artifact_created`、`completed`、`failed`。
  适合复用 `runtime_event_ledger -> TOOL_PROGRESS -> Live / Replay`，并继续遵守先持久化后发布、稳定事件身份、
  调用内顺序和幂等规则。
- **高频内容流**：Report 的增量文本可以通过受控、非耐久的 Live delta 事件实时展示，或者按受限频率保存
  可替换快照，但不适合把每个 token 都写成一行过程事实。图片 Base64、图片字节分片和模型原始响应不能放入
  presentation 或 Ledger；报告全文和图片二进制仍以 Artifact 为权威载体。

因此现有通用数据库表和 Java `TOOL_PROGRESS` 合同适用于 Report 与图片生成的阶段过程，但 DeepSearch 的
Python `deep_search_event.v1`、阶段白名单、Presentation Mapper 和 Replay Projector 仍是专属实现，不能直接
改名复用。快速接入时应抽取或新增足够小的通用 Rich 事件持久化能力，并分别补 Report / Image 的协议校验、
专属 presentation 和 Replay 投影。Report 的增量生成体验应由 Live delta 与终态 Artifact 配合实现；图片生成
应至少实时展示稳定阶段和最终图片 Artifact。这里的边界是避免把高频正文/二进制误当耐久事实，不是取消流式
体验、专属投影或工作台。

## 4. 对隔壁 Analysis 工具来源形态的调查

当前只能形成高概率判断，不能在缺少原始 Git 历史和来源声明时断言整包代码来自某个社区仓库：

- `auto_analysis.py` 直接以社区 `smolagents.CodeAgent`、`PythonInterpreterTool` 和 `Tool` 为 Agent 运行内核；
- `analysis_component` 下多份文件保留 `Author: liumin.423`、`Date: 2025/9/8` 的统一文件头，与当前仓库的
  一般代码风格不同；
- 取数能力依赖外部 `ANA_SCHEMA_URL`、`ANA_DATA_URL` 和 `modelCodeList` 合同，表现出从既有业务分析系统
  抽取并接入的特征；
- `insights.py` 明确写有“参考 tki 实现”，洞察类型还引用 Microsoft Research 的 Insight Types 文档；
- 外层 Java `DataAnalysisTool`、SSE 转发、Typed Output、专属输出表和 Replay Projector 则明显属于该项目的
  接入与工程化部分。

更稳妥的描述是：它很像“社区 Agent 框架 + 已有/外部分析组件 + 当前项目 Java/运行时适配”的组合，而不是
作者完全从零实现的单一工具。后续若要借鉴它，应重点核对 smolagents 版本、分析组件来源、外部取数服务的
可替代性和许可证，而不能假定只复制 Python 文件就能在本项目直接运行。

## 5. 未来真正启动时的快速接入顺序

1. 先确认当前阶段已经由用户验收，并检查工作树和数据库部署状态。
2. 核对隔壁仓库及目标文件的许可证、来源和实际依赖。
3. 沿 Python API、Java Tool、Typed Output / Ledger、Artifact、Replay / 前端展示读取完整调用链。
4. 明确完整目标效果、输入、终态 observation、Artifact descriptor、稳定阶段事件和 Report Live delta。
5. 优先复用当前 Port、Storage、Runtime Event、Replay、运行工作台与 Renderer；只做支撑第二、第三个 Rich
   Tool 所必需的通用化，不再次开展与目标无关的平台重构。
6. Report 验证流式生成、终态格式、Artifact 预览/下载和 Replay；生图验证 Agent 调用、工作台调用、文生图/
   图生图、历史、图片预览下载、Live / Replay 和关键失败。更高级质量优化再按剩余时间迭代。
