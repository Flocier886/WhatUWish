"""Artifact 存储的值对象与受控错误。

这些类型是 Python 工具侧与 Java Artifact Ledger 之间的稳定契约；
它们不包含任何具体存储实现（Local / S3）的配置或路径细节。
"""

from __future__ import annotations

from dataclasses import dataclass


class ArtifactStorageError(ValueError):
    """不携带 endpoint、bucket、object key 或凭证的受控存储失败。"""


@dataclass(frozen=True)
class StoredArtifact:
    """一次成功写入后交给工具与 Java Ledger 的稳定 Artifact 引用。"""

    artifact_id: str
    # local_artifact_storage 或 s3_object_storage；Java 按此选择读取方式。
    storage_type: str
    # 存储层稳定 key；工具与前端不得直接解析它。
    storage_key: str
    # 与 storage_key 保持一致的兼容引用字段。
    storage_ref: str
    file_name: str
    file_size: int
    mime_type: str
    file_hash: str


@dataclass(frozen=True)
class ArtifactStoredContent:
    """物理内容的只读元信息；当前读取流程只需要大小。"""

    size: int


@dataclass(frozen=True)
class ArtifactStorageScope:
    """Artifact 的独立存储分区；对象 key 不依赖该运行路径。"""

    # 通常来自 runId；缺失时回退 requestId 或匿名值。
    execution_id: str
    # 通常来自 sessionId；缺失时回退匿名值。
    caller_scope: str | None = None
