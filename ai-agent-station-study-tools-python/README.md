# ai-agent-station-study-tools-python

这是项目的 Python 工具服务工程，负责通过 FastAPI 暴露真实可调用的工具能力，供 Java 侧 Agent Runtime 通过 HTTP 接入。

## 目标

- 作为 Java Agent Runtime 的外部工具服务
- 提供统一的工具执行接口
- 为 Ledger、Artifact、Memory、Skill 等后续能力提供可结构化复用的工具结果

## 目录结构

```text
ai-agent-station-study-tools-python/
  app/
    api/        # FastAPI 路由
    runtime/    # 工具执行上下文、模型、注册表
    tools/      # 真实工具实现
    tests/      # Python 侧最小测试
    main.py
  requirements.txt
```

## 本地启动

1. 安装依赖

```bash
pip install -r requirements.txt
```

2. 启动服务

```bash
uvicorn app.main:app --host 0.0.0.0 --port 18081 --reload
```

3. 健康检查

```bash
curl http://localhost:18081/api/v1/health
```

## 接口

- `GET /api/v1/health`
- `GET /api/v1/tools`
- `POST /api/v1/tools/execute`

## 当前工具清单

- `directory_list`
  - 查看工作区目录结构
  - 关键参数：`path`、`maxDepth`、`includeHidden`
- `file_search`
  - 在工作区中按关键词搜索文件内容
  - 关键参数：`query`、`path`、`limit`、`glob`
- `file_read`
  - 读取工作区内文本文件
  - 关键参数：`path`
- `file_write`
  - 向工作区内写入文本文件
  - 关键参数：`path`、`content`、`mode`
- `json_extract`
  - 从 JSON 文本中抽取指定字段
  - 关键参数：`content`、`fields`
- `artifact_save`
  - 保存文本产物并返回产物引用
  - 关键参数：`name`、`content`、`artifactType`
- `artifact_read`
  - 按路径或名称读取已保存产物
  - 关键参数：`path` 或 `name`
- `web_fetch`
  - 抓取网页正文
  - 关键参数：`url`、`timeoutSeconds`
- `web_search`
  - 当前阶段占位搜索工具
  - 关键参数：`query`、`limit`

## 响应结构

所有工具统一返回：

```json
{
  "success": true,
  "output": "给 LLM 看的简洁 observation",
  "structured": {},
  "artifacts": [
    {
      "name": "report.md",
      "artifactType": "markdown",
      "artifactRole": "output",
      "visibility": "visible",
      "sourceType": "artifact_save",
      "sourceName": "artifact_save",
      "fileName": "report.md",
      "artifactId": "stable-artifact-id",
      "storageType": "local_artifact_storage",
      "storageRef": "session-a/run-a/stable-artifact-id-report.md",
      "storageKey": "session-a/run-a/stable-artifact-id-report.md",
      "contentSummary": "产物摘要",
      "mimeType": "text/markdown",
      "fileSize": 128,
      "metadata": {}
    }
  ],
  "errorCode": null,
  "errorMessage": null,
  "metadata": {}
}
```

## Artifact 存储配置

- `AI_AGENT_ARTIFACT_STORAGE_DIR`：真实 artifact 文件的稳定存储根目录，默认是 Python 工具项目工作区下的 `data/artifact-storage`。
- `AI_AGENT_ARTIFACT_RETENTION_SECONDS`：稳定 artifact 的保留秒数，默认 7 天；设置为 `0` 时关闭自动清理。

`artifact_save`、`file_write` 与 `skill_script_runner` 会把可复用文件保存为 `sessionId/runId/artifactId-fileName` 形式的 `storageKey`。`storageKey` 是跨进程和历史回放使用的稳定引用；`storageRef` 为兼容字段，不再承载临时绝对路径。`artifact_read` 优先接受 `storageKey` 或 `artifactId`，读取动作不会产生新的 artifact。

说明：

- `output`
  - 面向 ReAct observation，要求简洁、稳定、可继续推理
- `structured`
  - 面向程序消费，保留结构化字段；普通结构化结果不会自动视为产物
- `artifacts`
  - 面向账本与产物复用，只放文件写出、脚本输出、用户上传、工具显式生成的可寻址对象
- `metadata`
  - 面向调试、统计和扩展

Artifact 约定：

- Python 工具不直接访问 Java ledger 或数据库，只声明产物元信息。
- Java runtime 会在 tool invocation ledger 写入后统一收集 `artifacts`、skill runner 的 `generatedArtifacts`、map 型 `artifactRefs`，并写入 `artifact_ledger`。
- `artifact_read` 是读取动作，不返回新的 `artifacts`，避免把一次读取误记成新产物。
- `llmObservation/output` 继续面向模型决策，只保留摘要、路径和读取建议，不承载完整大文件内容。

## 测试建议

可以先分别验证：

1. Python 服务是否启动成功
2. `GET /api/v1/tools` 是否能看到全部工具
3. Java 侧 `PythonToolRuntimeLiveTest`
4. Java 侧 `ReActPythonToolFlowLiveTest`

## 一个适合联调的复杂提示词

```text
请先使用 directory_list 查看 ai-agent-station-study-tools-python/app/tools 目录，
再使用 file_search 搜索 artifact_save 的实现位置，
接着读取对应文件并整理一段中文摘要，
然后使用 artifact_save 保存为 tool-summary.txt，
最后通过 artifact_read 回读这个产物并告诉我结果。
```

## Artifact Storage 配置

- `AI_AGENT_ARTIFACT_STORAGE_DIR`：稳定 artifact 存储根目录。
- `AI_AGENT_ARTIFACT_RETENTION_SECONDS`：保留秒数；`0` 表示关闭过期清理。
- `AI_AGENT_ARTIFACT_PREVIEW_LIMIT`：`artifact_read` 返回的最大文本预览长度。
- Java 存储网关：`agent.artifact-storage.python-service`、`agent.artifact-storage.python-endpoint` 与 `agent.artifact-storage.preview-limit`。
