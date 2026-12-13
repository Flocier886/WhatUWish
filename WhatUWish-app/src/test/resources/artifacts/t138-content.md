# 内容交付验收

这是本次写入的第一版正文，用于验证 workspace 写入链路是否正常工作。
文档包含必备的说明段落、无序列表与代码块三类结构。
所有内容均为纯文本 Markdown，不依赖外部资源即可阅读。

## 结构清单

- 一级标题：内容交付验收
- 中文说明段落：共三行
- 无序列表：当前这一段
- 围栏代码块：见下方示例

```python
def acceptance_check(items: list[str]) -> bool:
    """校验结构是否齐全。"""
    required = {"heading", "paragraph", "list", "code_block"}
    return required.issubset(set(items))
```

第二版：内容已更新
