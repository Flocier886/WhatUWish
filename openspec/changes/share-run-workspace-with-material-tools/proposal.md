## Why

第一包已将用户文件物化到 Run 工作区，但材料工具在每次调用时又读取原字节、通过 HTTP 发送给 Python，并在 Python 建立第二个临时工作区。重复传输和复制增加内存与网络开销，也使材料工具无法连续使用同一工作区里的生成文件。

## What Changes

- Java 将当前 Run 工作区路径和已解析的相对文件路径交给 Python 材料服务；Python 直接读写共享目录。
- 材料工具生成文件保留在本轮 `outputs/`，由 Java 按现有 Artifact 合同登记与交付；移除原字节 multipart 与 Base64 输出回传。
- 材料工具与 `workspace_*` 工具共享同一 Run 文件状态，保留原有输入选择、文件身份、输出 Artifact 和运行结束清理行为。
- 当前变更要求 Java/Python 进程可见同一工作区路径；跨 Run 会话工作区由下一步单独调整。

## Capabilities

### New Capabilities

- `shared-run-material-workspace`: 材料工具按当前 Run 的共享工作区路径读取、生成并登记文件。

### Modified Capabilities

无。

## Impact

影响 Run 工作区配置、Java 材料工具文件解析与 HTTP 客户端、Python 材料入口与服务、材料工具测试和部署说明。不新增数据库表，不改变会话文件上传与 Run input Artifact 的语义。
