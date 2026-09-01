## 1. 网页 artifact 保真

- [x] 1.1 移除 `web_fetch` 将提取正文写入 artifact 前的长度截断，并保持写入失败语义。
- [x] 1.2 将首次 `web_fetch` observation 正文摘要调整为最多 500 字符，并防止 artifact 格式化器重复追加正文摘要。

## 2. 按需读取

- [x] 2.1 将 `artifact_read` 默认单次读取额度调整为 5,000 字符，并保持 offset 分段元数据。

## 3. 验证

- [x] 3.1 更新 Python 单元测试，覆盖完整 artifact 保存、500 字符首次摘要和 5,000 字符分段读取。
- [x] 3.2 更新 Java 单元测试，覆盖 artifact observation 格式化不包含正文摘要。
- [x] 3.3 运行受影响的 Python 与 Java 测试，并执行静态差异检查。
