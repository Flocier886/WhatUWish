# 增强 Python 工作区工具并标准化输出设计

## 1. 设计目标
本次设计要解决的核心问题不是“再多加几个 Python 文件”，而是把 Python 工具层从“已打通的可调用层”提升为“稳定可扩展的工作区能力层”。

设计目标：
- 提供工作区探索、搜索、产物回读能力
- 明确 Python 工具输出的稳定契约
- 让 Java 侧配置与 Python 注册表保持一致
- 让后续 Skill / Memory / Ledger 可以复用这些工具结果，而不是重新解析自然语言

## 2. 总体结构

```text
User Request
  -> ReAct / Workflow
     -> ToolCollectionFactory
        -> PythonToolAdapter
           -> PythonToolClient
              -> FastAPI /tools/execute
                 -> ToolRegistry
                    -> directory_list
                    -> file_search
                    -> file_read
                    -> file_write
                    -> artifact_read
                    -> artifact_save
     -> Ledger / Memory / Summary
```

本次不改变 Java <-> Python 的通信方式，仍然采用：
- Java HTTP Client
- Python FastAPI
- `POST /api/v1/tools/execute`

## 3. 新增工具设计

### 3.1 directory_list
职责：
- 查看某个工作区路径下的目录与文件结构
- 支持有限深度，避免一次返回过大

输入建议：
- `path`
- `maxDepth`
- `includeHidden`

输出建议：
- `output`
  - 适合 LLM 直接看的紧凑目录树文本
- `structured`
  - `path`
  - `entries[]`
    - `name`
    - `path`
    - `type`
    - `size`
- `metadata`
  - `entryCount`

### 3.2 file_search
职责：
- 在受控工作区中按关键词搜索文件内容
- 返回命中文件、命中行号、简要片段

输入建议：
- `query`
- `path`
- `limit`
- `glob`

实现建议：
- Python 侧优先调用 `rg`，如果环境不可用再退化为纯 Python 遍历

输出建议：
- `output`
  - 紧凑的命中摘要文本
- `structured`
  - `query`
  - `matches[]`
    - `path`
    - `line`
    - `snippet`
- `metadata`
  - `matchCount`

### 3.3 artifact_read
职责：
- 回读由 `artifact_save` 保存过的产物
- 支持按路径直接读取
- 也可支持按产物名回读最近保存版本

输入建议：
- `path`
- `name`

输出建议：
- `output`
  - 产物文本前 N 字
- `structured`
  - `path`
  - `content`
  - `artifactType`
- `metadata`
  - `length`

约束：
- 至少提供一种稳定定位方式
- 首版可先按 `path` 为主，`name` 作为可选增强

## 4. Python 工具输出标准化

### 4.1 统一响应协议
继续保留现有统一返回结构：

```json
{
  "success": true,
  "output": "给 LLM 的简洁 observation",
  "structured": {},
  "artifacts": [],
  "errorCode": null,
  "errorMessage": null,
  "metadata": {}
}
```

### 4.2 输出分层约束
每个 Python 工具都必须遵循：
- `output`
  - 面向 LLM，紧凑、可继续推理
- `structured`
  - 面向程序消费，字段稳定
- `artifacts`
  - 面向产物账本与后续复用
- `metadata`
  - 面向调试与统计

避免：
- 把完整大对象全塞到 `output`
- 让 `structured` 字段随工具随意漂移

### 4.3 Python 层代码质量要求
Python 侧不是附属脚本层，需明确要求：
- 每个工具具备清晰中文注释
- 每个工具具备参数校验
- 每个工具具备稳定错误码
- 每个工具具备最小测试覆盖
- 工具文件命名、结构、返回格式统一

## 5. Java 侧同步设计

### 5.1 配置同步
更新：
- `application-dev.yml`
- `application-test.yml`

新增工具配置：
- `directory_list`
- `file_search`
- `artifact_read`

需要同步：
- name
- type=python
- description
- pythonService
- pythonEndpoint
- params schema

### 5.2 默认工具集
默认启用工具建议扩展为：
- `directory_list`
- `file_search`
- `file_read`
- `file_write`
- `json_extract`
- `artifact_read`
- `artifact_save`
- `web_fetch`

`web_search` 是否默认启用：
- 建议继续暂不放入默认启用集
- 因其当前仍偏占位实现，避免误导主链路

### 5.3 Java 侧结果消费
保持当前已经形成的分层：
- `outputText`
  - 只给 ReAct observation 使用
- `outputData`
  - 存结构化结果
- `rawPayload`
  - 存完整包装结果

这样后续 Memory / Ledger / Replay 可以继续基于 `rawPayload` 和 `outputData` 增强，而不污染主推理链路。

## 6. 测试设计

### 6.1 Python 侧
补充：
- registry 中包含新工具
- 关键工具的 smoke test
- 目录列举 / 搜索 / 产物回读最小用例

### 6.2 Java 直连工具 live test
扩展当前 `PythonToolRuntimeLiveTest`
覆盖：
- `directory_list`
- `file_search`
- `artifact_read`

### 6.3 ReAct 多工具 live test
补充至少一条新场景：

```text
先列出 Python 工具项目目录，
再搜索 artifact_save 的实现位置，
读取对应文件，
整理一句摘要并保存为产物，
最后回读该产物确认结果。
```

这类场景可以验证：
- 多工具串联
- observation 连续消费
- artifact 可回读

## 7. 风险与边界

### 7.1 输出过大
风险：
- `directory_list` 目录过大
- `file_search` 命中过多
- `artifact_read` 内容过长

控制方式：
- 限制条目数
- 限制深度
- 限制 `output` 文本长度
- 详细内容放入 `structured`

### 7.2 路径越权
风险：
- 工作区外访问

控制方式：
- 继续沿用受控工作区根目录校验

### 7.3 工具结果不稳定
风险：
- 新工具返回结构风格不统一

控制方式：
- 明确统一响应模型
- 在 proposal / tasks 中要求逐项校验

## 8. 设计结论
本次变更不是简单新增三个工具，而是把 Python 工具层向“工作区能力底座”推进一层。  
新增 `directory_list / file_search / artifact_read` 后，ReAct 将具备更像开发助手的基础探索能力；输出标准化后，后续 Skill / Memory / Replay 的接入成本也会显著降低。
