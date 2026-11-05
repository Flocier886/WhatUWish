## 1. 来源读取合同

- [x] 1.1 修正 `web_fetch` 公开结果与 observation，按 Artifact ID 提示正文读取和分析
- [x] 1.2 精确放行同会话 `web_fetch` 网页 source 的 `artifact_read`，覆盖越权和软删除

## 2. 分析输入桥

- [x] 2.1 在材料入口复用 Artifact 物化，校验 3C 来源类型、归属、内容和大小
- [x] 2.2 为 `code_execution` 与 `code_interpreter` 增加来源 ID 参数并只向 Python 传授权路径

## 3. 验证与交接

- [x] 3.1 完成网页/DeepSearch 来源、跨 Run、非法来源、产物路径的定向测试
- [x] 3.2 运行 OpenSpec、Java/Python 回归和可用的真实闭环，记录四类状态交接
- [x] 3.3 用真实 DeepSearch 来源包完成一次来源导入、代码分析和产物交付验收
