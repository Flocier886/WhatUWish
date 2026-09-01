## Context

`web_fetch` 当前将正文先裁剪后写入本地 artifact storage。这样限制了 storage 占用，却把 LLM observation 的预算错误地变成了 artifact 的信息保真边界。真实验收同时显示，artifact 元数据格式化器会把内容摘要附加到 observation，导致首次抓取 observation 明显长于参考项目 master。

master 的可取职责划分是：完整提取正文进入文件产物；Python 到 Java 的 inline 内容可受传输预算限制；Java 只将短摘要和文件引用交给 LLM；需要详情时再经受限读文件工具读取。

## Goals / Non-Goals

**Goals:**

- 使 `web_fetch` artifact 保留完整、提取后的正文。
- 将首次抓取的 LLM observation 收敛到 master 同级信息形态：身份信息、最多 500 字符摘要和后续读取指引。
- 保持 `artifact_read` 的可定位分段语义，并将默认单次内容额度设为 5,000 字符。
- 确保 artifact 元数据追加不会重新注入正文摘要。

**Non-Goals:**

- 不增加对象存储、配额服务、大文件流式下载或 artifact 预览 API。
- 不让完整正文进入 canonical tool payload、SSE、Replay 或跨 Run memory。
- 不修改 DeepSearch、数据库模式或全局 ReAct context compaction 策略。

## Decisions

### 完整正文是 artifact 的内容边界

`web_fetch` 在提取和安全校验成功后，将完整正文交给 artifact storage；移除仅为网页正文设置的写前截断。artifact 可用性和写入失败语义维持不变。

选择该方案而不是保留 6,000 字符写入限制，是因为可按需读取的 artifact 必须保留源产物完整性；存储配额属于后续独立的存储治理能力，不应伪装为读取预算。

### 首次 observation 仅为行动摘要

`web_fetch` 的正文摘要限制为 500 字符。观察文本只描述抓取事实、标题、最终 URL、摘要、artifact 标识和下一步 `artifact_read` 指引。Java artifact formatter 只附加 artifact 身份元数据，不能额外加入正文/内容摘要。

选择这一方案而不是让 formatter 追加内容摘要，是为了保证任何 artifact-producing 工具都不会绕过工具自身的 observation 预算。

### 后续读取保持分段但约束默认返回量

`artifact_read` 继续使用 `offset`、`limit`、`hasMore`、`nextOffset`，默认读取 5,000 字符。它读取的是完整保存的 artifact，单次返回正文仍只进入当前工具 observation，不进入 canonical result。

选择分段协议而不是 master 通用文件工具的纯前缀截取，是保留当前项目已经具备的可继续读取能力；5,000 字符只对齐 master 的常用单次额度，不改变现有定位契约。

## Risks / Trade-offs

- [长网页导致 artifact 占用增加] -> 当前仅恢复正文保真；后续将存储配额、文件大小限制和对象存储迁移作为独立变更治理。
- [单次 artifact_read 仍可能给 LLM 较长文本] -> 本变更保留 5,000 字符硬额度和定位信息；全局 context budget 与前端 presentation budget 分离另行设计。
- [存量 artifact 仍是已截断正文] -> 不迁移历史产物；仅新写入的 `web_fetch` artifact 完整保留正文。
