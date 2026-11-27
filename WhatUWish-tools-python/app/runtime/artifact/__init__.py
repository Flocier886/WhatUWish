"""Python 工具侧的 Artifact 存储公共服务。

这是 Java Artifact 文件管理能力在 Python 侧的对等实现：对外提供稳定的
persist / inspect / read / cleanup 函数，对内按 Port/Adapter 拆分。

- ``models``：工具与 Java Ledger 共享的值对象与受控错误；
- ``settings``：YAML / 本机覆盖 / 环境变量的配置解析；
- ``port``：物理存储 SPI；
- ``backends``：Local 与 S3-compatible Adapter；
- ``paths``：storageKey、文件名与路径预算的统一规则；
- ``runtime``：Backend 路由、缓存与公共读写入口。

调用方应只导入本包，不直接依赖上述子模块，以便后续替换实现。
"""

from __future__ import annotations

from app.runtime.artifact.backends import LocalArtifactStorageBackend, S3ArtifactStorageBackend
from app.runtime.artifact.constants import (
    DEFAULT_ARTIFACT_PREVIEW_LIMIT,
    DEFAULT_ARTIFACT_RETENTION_SECONDS,
    LOCAL_STORAGE_TYPE,
    S3_STORAGE_TYPE,
)
from app.runtime.artifact.models import (
    ArtifactStorageError,
    ArtifactStorageScope,
    ArtifactStoredContent,
    StoredArtifact,
)
from app.runtime.artifact.paths import build_s3_object_key
from app.runtime.artifact.port import ArtifactStorageBackend
from app.runtime.artifact.runtime import (
    ArtifactStorageRuntime,
    artifact_preview_limit,
    artifact_retention_seconds,
    artifact_storage_root,
    artifact_storage_runtime,
    cleanup_expired_artifacts,
    inspect_artifact,
    persist_bytes,
    persist_file,
    persist_text,
    read_artifact_range,
    remove_unregistered_artifact,
    reset_artifact_storage_runtime,
    resolve_artifact_id,
    resolve_artifact_key,
    resolve_latest_by_file_name,
    resolve_storage_key,
    scope_from_tool_context,
    storage_key_for_path,
)
from app.runtime.artifact.settings import ArtifactStorageSettings

__all__ = [
    "ArtifactStorageBackend",
    "ArtifactStorageError",
    "ArtifactStorageRuntime",
    "ArtifactStorageScope",
    "ArtifactStorageSettings",
    "ArtifactStoredContent",
    "DEFAULT_ARTIFACT_PREVIEW_LIMIT",
    "DEFAULT_ARTIFACT_RETENTION_SECONDS",
    "LOCAL_STORAGE_TYPE",
    "LocalArtifactStorageBackend",
    "S3ArtifactStorageBackend",
    "S3_STORAGE_TYPE",
    "StoredArtifact",
    "artifact_preview_limit",
    "artifact_retention_seconds",
    "artifact_storage_root",
    "artifact_storage_runtime",
    "build_s3_object_key",
    "cleanup_expired_artifacts",
    "inspect_artifact",
    "persist_bytes",
    "persist_file",
    "persist_text",
    "read_artifact_range",
    "remove_unregistered_artifact",
    "reset_artifact_storage_runtime",
    "resolve_artifact_id",
    "resolve_artifact_key",
    "resolve_latest_by_file_name",
    "resolve_storage_key",
    "scope_from_tool_context",
    "storage_key_for_path",
]
