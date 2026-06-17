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
  "artifacts": [],
  "errorCode": null,
  "errorMessage": null,
  "metadata": {}
}
```

说明：

- `output`
  - 面向 ReAct observation，要求简洁、稳定、可继续推理
- `structured`
  - 面向程序消费，保留结构化字段
- `artifacts`
  - 面向账本与产物复用
- `metadata`
  - 面向调试、统计和扩展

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
