"""Artifact 物理存储的 Port 抽象。

工具层、Rich Tool 与材料工具只依赖这里的接口与值对象；Local / S3 的具体实现
位于 ``backends.py``，由 ``ArtifactStorageRuntime`` 按配置路由。
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from pathlib import Path

from app.runtime.artifact.models import ArtifactStorageScope, ArtifactStoredContent, StoredArtifact


class ArtifactStorageBackend(ABC):
    """Artifact 物理存储 SPI；工具和 DeepSearch 不依赖具体实现。"""

    # 当前 Backend 可处理的存储类型，随 Artifact descriptor 交给 Java Ledger。
    storage_type: str

    @abstractmethod
    def persist_bytes(self, content: bytes, file_name: str, scope: ArtifactStorageScope,
                      artifact_id: str) -> StoredArtifact:
        """将内存中的字节保存为稳定 Artifact，并返回其存储定位信息。"""
        raise NotImplementedError

    @abstractmethod
    def persist_file(self, source: Path, file_name: str, scope: ArtifactStorageScope,
                     artifact_id: str) -> StoredArtifact:
        """将已有本地文件复制或上传为稳定 Artifact。"""
        raise NotImplementedError

    @abstractmethod
    def inspect(self, storage_key: str) -> ArtifactStoredContent:
        """检查指定 Artifact 是否可用，并返回大小等物理内容信息。"""
        raise NotImplementedError

    @abstractmethod
    def read_range(self, storage_key: str, offset: int, limit: int) -> bytes:
        """按偏移量分段读取 Artifact，避免一次加载完整内容。"""
        raise NotImplementedError

    @abstractmethod
    def resolve_key(self, artifact_id: str) -> str | None:
        """根据稳定 artifactId 解析对应的 storageKey；不存在时返回 None。"""
        raise NotImplementedError

    @abstractmethod
    def remove(self, storage_key: str) -> None:
        """只供未登记新产物的失败补偿使用，不参与正常软删除。"""
        raise NotImplementedError
