---
name: deliverable-persistence
description: 在本运行时持久化文本/表格/报告交付物的选型与操作规范：区分 workspace_write+workspace_register、rich 工具自动登记、report_tool 三种落盘路径，处理调用方逐字给定的文件名与内容、只保存一次、以及保存后如何自证结果。适用于“帮我保存一个文件/产物”、生成报告或数据附件、需要给用户可下载交付物的场景。
---

# deliverable-persistence

## 技能定位

回答一个问题：**这次要落盘的东西，应该写进工作区并显式登记，还是走 rich 工具/report_tool？**
并保证文件名与内容在“调用方已精确指定”时逐字保真。

## 落盘路径（按用途选，不要混用）

| 需求 | 用哪个 | 落点 |
| --- | --- | --- |
| 会话内可复用、后续步骤要读的工作文件 | `workspace_write`（写 `outputs/`） | 会话工作区 |
| 用户要“下载/交付”的单个文本文件 | `workspace_write` 后 **必须** `workspace_register` | 工作区 → 注册为 Artifact |
| 二进制交付物（xlsx/png/pdf/docx/pptx） | 专用生成工具：`excel_generator` / `image_generation_tool` / `document_generate` / `slides_generate` | `outputs/`，**自动登记**为 Artifact；返回路径 + 完整 artifactId |
| 脚本生成的文本/数据文件（大文件、批量产出） | `bash` / `code_execution` 直接写到 `outputs/` | `outputs/`，**自动登记**并返回（部分）artifactId；同一路径再次生成只更新当前版本 |
| 正式长报告（md/html/ppt） | `report_tool`（消费已有 Artifact 或工作区材料，不重贴全文） | 报告 Artifact |

`workspace_write` 只写文件，返回里通常是 `registered: false` 并提示“调用 workspace_register 交付”；
`workspace_register` 返回路径 + **一个完整 artifactId**，用户可预览/下载。
rich 工具（生成类、代码分析、报告）会自动登记，**不要再补 `workspace_register`**。

**同一路径只有一个 Artifact**：同一 Run 内对同一 `outputs/` 路径重复生成时，artifactId 保持不变，内容以**最后一次**写入为准；不要为了“更新版本”再调 `workspace_register`，也不要生成 `note(1).txt` 之类的副本。显式 `workspace_register` 返回 `created` / `updated` / `reason`：`duplicate` 表示内容未变，`version_updated` 表示已原地更新同一产物。回报时使用运行时给出的**完整 artifactId**；不要编造。

**读取区别**：
- 工作区文件：`workspace_read(path=outputs/...)`
- rich 工具产生的文本产物：按格式用 material reader，`file_path=<完整 artifactId>`：
  - Markdown：`markdown_processor(operation=read, file_path=<artifactId>)`
  - 纯文本/TXT：`text_processor(operation=read, file_path=<artifactId>)`
  - PDF：`pdf_reader(operation=read, file_path=<artifactId>)`（结构用 `pdf_structure`）
  - Word：`word_reader(file_path=<artifactId>)`
  - Excel：`excel_reader(file_path=<artifactId>)`
  - CSV/TSV：`csv_processor(operation=read, file_path=<artifactId>)`
  - HTML：`html_processor(operation=read, file_path=<artifactId>)`
  - 图片文字：`image_ocr(file_path=<artifactId>)`
- 二进制/图片预览：使用产物预览/下载；模型只需引用完整 artifactId。

所以“先写工作区再让用户下载”和“rich 工具自动登记”是两种不能互相替代的路径。

## 操作要点

1. **逐字保真**：调用方给了精确的 `name` / `content` 时，不要改名、不要加扩展名、不要 trim、不要补换行、不要“优化”措辞。
   - `content` 里的 `\n` / `\t` / `\"` 是转义写法（JSON、命令行口径常见），写入时还原成**真实换行/制表符**，不要把字面反斜杠 `n` 存进文件；Markdown 段落要保留原有空行（`# 标题\n\n- A\n- B` 是“标题 + 空行 + 两条列表”，不是一行）。
   - `name` 的扩展名与内容类型分开判断：`.txt` → text，`.md` → markdown，`.json` → json；扩展名照原样保留，不要因为类型是 text 就删掉 `.txt`。
   - `output_path` 已写 `outputs/...` 时原样传入（`excel_generator` 等接受带前缀路径），不要自行去掉或补绝对路径。
2. **只保存一次**：明确要求“只保存一次”时，单次调用即结束，不重试、不追加校验写入、不再生成同名副本。
3. **不要自造内容**：用户只说“保存一个文本文件”却没给内容时，先写占位内容并**明确告知是占位**、请其提供正文；不要编造正文当成交付物。
4. **保存后回报可核对的字段**：文件名、内容摘要（或长度）、完整 artifactId、大小。这是“存成功了吗”的唯一自证方式。
5. **覆盖而非堆副本**：同路径重复写会更新同一 Artifact 的当前版本；要保留独立交付物时另起带语义的文件名，不要在 `outputs/` 里堆 `note(1).txt` 这类名字。
6. **文件名含任务关键词**：工作区文件应可被后续 `workspace_glob`/`grep` 发现，避免 `tmp1.txt`、`out.txt`。
7. **“只调用一次 X” 是硬约束**：调用方写明“只调用一次某工具、不要调用其他工具”时，不做前置 `workspace_list` 侦察、不做后置回读校验、不补 `workspace_register`；一次调用 + 一段确认即收尾。
8. **多步串行要按序**：“先 workspace_write 再 workspace_register”属依赖链，必须等写入结果返回成功再登记，不能凭猜的路径并行发起。
9. **确认信息随工具形态变**：`workspace_register` 报文件名+路径+artifactId+字节数；`excel_generator` 报 `outputs/` 路径+工作表名+数据行数+artifactId（注意其 `stats.total_rows` **含表头行**，2 行数据会返回 3，回报数据行数时自己减 1）；`image_generation_tool` 报 artifactId+图片格式；`report_tool` 只报报告 artifactId 与使用的材料份数；`bash` 报退出码+输出路径（有 artifactId 才报）。
10. **命令行逐字执行**：调用方给了精确 `command` 时原样传入，不要追加 `&& ls -l`、`| head`、`&& wc -c` 之类的自检尾巴——那既改写了命令，也会破坏“只调用一次”的约束；需要字节数就自己按内容推算，不要额外跑 `wc`。

## 校验与失败处理

- `workspace_write` 写入的字节数应与内容字节数一致（ASCII 内容和 UTF-8 中文各按字节计）；明显偏大/偏小先怀疑多写了换行或编码问题。
- 字节数应在**调用前**就算好（如 `'A'*70000` → 70000 字节；中文按 UTF-8 每字 3 字节），这样“只调用一次”与“能自证”不冲突，无需事后回读。
- 需要确认工作区内容时用 `workspace_read`；需要确认 rich 产物文本时按格式用 material reader（`file_path=<完整 artifactId>`）。
- 报错时按工具原文回报工具名与错误要点，不要静默换成另一条路径“绕过”用户的明确指令。
- 同一次运行里连续保存多个同类产物时逐条独立调用、独立回报，不要合并成一次调用再拆分结果。

## 反模式

- 用工作区写二进制交付物后忘记 `workspace_register`，用户拿不到下载入口。
- 用 `workspace_write` 存结构化产物后忘记 `workspace_register`，用户拿不到下载入口。
- 把已有 Artifact 全文读出来再塞进 `report_tool` 参数——直接传 `inputArtifactIds`（完整 artifactId）。
- 为了“保险”把同一份内容同时写工作区和 Artifact，除非用户明确要两种形态。
- 已由 rich 工具自动登记的输出再补 `workspace_register`。
