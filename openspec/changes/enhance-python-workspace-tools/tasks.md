# 增强 Python 工作区工具并标准化输出任务拆解
## 进度
- [x] 1. 新增工作区探索与产物回读工具
- [x] 2. 标准化 Python 工具输出与注释
- [x] 3. 同步 Java 工具配置与默认启用集
- [x] 4. 扩展 Java / Python 联调测试
- [x] 5. 补充 README 与使用示例

## 1. 新增工作区探索与产物回读工具
- [x] 新增 `directory_list.py`
- [x] 新增 `file_search.py`
- [x] 新增 `artifact_read.py`
- [x] 在 `registry.py` 中注册三个新工具
- [x] 为新工具补最小参数校验与错误码
- [x] 确保新工具仍受工作区路径边界约束

## 2. 标准化 Python 工具输出与注释
- [x] 统一检查现有工具的 `output / structured / artifacts / metadata` 返回约束
- [x] 为现有工具与新工具补必要中文注释
- [x] 统一错误码风格与失败返回结构
- [x] 控制 `output` 文本长度，避免 observation 过大
- [x] 确保 Python 侧实现保持清晰、稳定、可读

## 3. 同步 Java 工具配置与默认启用集
- [x] 更新 `application-dev.yml`
- [x] 更新 `application-test.yml`
- [x] 新增 `directory_list` 配置
- [x] 新增 `file_search` 配置
- [x] 新增 `artifact_read` 配置
- [x] 调整默认启用工具集合，确保 Java / Python 注册表一致

## 4. 扩展 Java / Python 联调测试
- [x] 扩展 Python 侧 runtime smoke test，覆盖新增工具注册
- [x] 扩展 `PythonToolRuntimeLiveTest`
- [x] 新增至少一个多工具串联真实流程测试
- [x] 验证 目录查看 -> 搜索 -> 读取 -> 保存 -> 回读 的主链路
- [x] 验证 `runId`、tool ledger、artifact ledger 在多工具场景下保持一致

## 5. 补充 README 与使用示例
- [x] 更新 Python 工具工程 README 中的工具清单
- [x] 补充新增工具的参数说明
- [x] 补充本地启动与联调示例
- [x] 补充至少一个复杂测试样例，方便后续直接复用

## 完成标准
- [x] Python 侧具备 `directory_list / file_search / artifact_read`
- [x] Java 默认工具集与 Python 注册工具保持一致
- [x] Python 输出结构进一步标准化
- [x] 新增工具具备最小测试覆盖
- [x] 多工具串联 live 流程可稳定跑通
