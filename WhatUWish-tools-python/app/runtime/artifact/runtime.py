"""Artifact 存储运行时：Backend 路由、缓存与面向工具的公共读写函数。

工具层只调用本模块的函数，不直接实例化 Backend。运行时按配置选择 Local 或 S3，
并对一次写入失败做“仅回收本次随机 artifactId”的补偿。
"""

from __future__ import annotations

import os
import time
from functools import lru_cache
from pathlib import Path
from uuid import uuid4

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
from app.runtime.artifact.paths import _safe_file_name
from app.runtime.artifact.port import ArtifactStorageBackend
from app.runtime.artifact.settings import ArtifactStorageSettings
from app.runtime.models import ToolContext


class ArtifactStorageRuntime:
    """按配置持有可用 Backend，并把 storageType 路由到对应实现。"""

    def __init__(self, settings: ArtifactStorageSettings):
        self.settings = settings
        backends: dict[str, ArtifactStorageBackend] = {
            LOCAL_STORAGE_TYPE: LocalArtifactStorageBackend(Path(settings.local_root)),
        }
        if settings.s3_enabled:
            backends[S3_STORAGE_TYPE] = S3ArtifactStorageBackend(settings)
        self.backends = backends

    def active_backend(self) -> ArtifactStorageBackend:
        """返回当前配置声明的存储类型对应的 Backend。"""
        return self.backend(self.settings.active_type)

    def backend(self, storage_type: str | None) -> ArtifactStorageBackend:
        """按调用方声明的 storageType 选择 Backend；未启用时明确失败。"""
        selected = storage_type or self.settings.active_type
        backend = self.backends.get(selected)
        if backend is None:
            raise ArtifactStorageError("请求的 Artifact storage Backend 未启用。")
        return backend


def scope_from_tool_context(context: ToolContext) -> ArtifactStorageScope:
    """把工具调用的运行上下文转换为存储分区；缺失字段回退匿名值。"""
    return ArtifactStorageScope(
        execution_id=context.run_id or context.request_id or "anonymous-run",
        caller_scope=context.session_id or "anonymous-session",
    )


def artifact_storage_root() -> Path:
    """当前配置下的 Local 存储根目录。"""
    return Path(ArtifactStorageSettings.load().local_root)


def artifact_retention_seconds() -> int:
    """读取保留秒数环境变量；非法或缺失时使用 7 天默认值，0 表示不清理。"""
    raw_value = os.getenv("AI_AGENT_ARTIFACT_RETENTION_SECONDS", "").strip()
    if not raw_value:
        return DEFAULT_ARTIFACT_RETENTION_SECONDS
    try:
        return max(0, int(raw_value))
    except ValueError:
        return DEFAULT_ARTIFACT_RETENTION_SECONDS


def artifact_preview_limit() -> int:
    """读取旧本地预览预算；上限 100,000 字符，非法值回退默认值。"""
    raw_value = os.getenv("AI_AGENT_ARTIFACT_PREVIEW_LIMIT", "").strip()
    if not raw_value:
        return DEFAULT_ARTIFACT_PREVIEW_LIMIT
    try:
        return min(100_000, max(1, int(raw_value)))
    except ValueError:
        return DEFAULT_ARTIFACT_PREVIEW_LIMIT


def artifact_storage_runtime() -> ArtifactStorageRuntime:
    """获取按当前配置缓存（最多 8 份）的 Storage 运行时。"""
    return _runtime_for_settings(ArtifactStorageSettings.load())


@lru_cache(maxsize=8)
def _runtime_for_settings(settings: ArtifactStorageSettings) -> ArtifactStorageRuntime:
    """配置快照不可变，因此可以直接作为缓存键。"""
    return ArtifactStorageRuntime(settings)


def reset_artifact_storage_runtime() -> None:
    """仅供配置合同测试或显式进程重载使用。"""
    _runtime_for_settings.cache_clear()


def persist_text(content: str, file_name: str, scope: ArtifactStorageScope | ToolContext) -> StoredArtifact:
    """把 UTF-8 文本保存为稳定 Artifact。"""
    return persist_bytes(content.encode("utf-8"), file_name, scope)


def persist_file(source: Path, file_name: str | None, scope: ArtifactStorageScope | ToolContext) -> StoredArtifact:
    """把已有本地文件登记为稳定 Artifact；失败时补偿回收本次对象。"""
    active = artifact_storage_runtime().active_backend()
    artifact_id = uuid4().hex
    try:
        return active.persist_file(source, file_name or source.name, _storage_scope(scope), artifact_id)
    except Exception:
        # 上传后校验失败也可能留下物理对象；新随机 ID 从未进入账本，可以安全补偿。
        try:
            key = active.resolve_key(artifact_id)
            if key:
                active.remove(key)
        except Exception:
            pass
        raise


def persist_bytes(content: bytes, file_name: str, scope: ArtifactStorageScope | ToolContext) -> StoredArtifact:
    """把内存字节登记为稳定 Artifact；补偿逻辑与 persist_file 一致。"""
    active = artifact_storage_runtime().active_backend()
    artifact_id = uuid4().hex
    try:
        return active.persist_bytes(content, file_name, _storage_scope(scope), artifact_id)
    except Exception:
        # 与 persist_file 一致：校验失败后只回收本次随机 ID 对应的对象。
        try:
            key = active.resolve_key(artifact_id)
            if key:
                active.remove(key)
        except Exception:
            pass
        raise


def inspect_artifact(storage_key: str, storage_type: str | None = None) -> ArtifactStoredContent:
    """按 storageType 检查 Artifact 的物理可用性。"""
    return artifact_storage_runtime().backend(storage_type).inspect(storage_key)


def read_artifact_range(storage_key: str, offset: int, limit: int,
                        storage_type: str | None = None) -> bytes:
    """按 storageType 分段读取 Artifact 内容，不产生新的 Artifact。"""
    return artifact_storage_runtime().backend(storage_type).read_range(storage_key, offset, limit)


def resolve_artifact_key(artifact_id: str, storage_type: str | None = None) -> str | None:
    """按 storageType 解析 artifactId 对应的 storageKey。"""
    return artifact_storage_runtime().backend(storage_type).resolve_key(artifact_id)


def remove_unregistered_artifact(storage_key: str, storage_type: str) -> None:
    """材料调用失败时清理仅由本次调用创建、尚未提交账本的对象。"""
    artifact_storage_runtime().backend(storage_type).remove(storage_key)


# 以下 Path helper 仅保留给 Local Backend 测试和历史内部调用；正式工具读取使用上面的 Port。
def resolve_storage_key(storage_key: str) -> Path:
    """把 Local storageKey 解析为受控根目录内的绝对路径。"""
    return LocalArtifactStorageBackend(artifact_storage_root()).resolve_path(storage_key)


def resolve_artifact_id(artifact_id: str) -> Path | None:
    """在 Local 存储中按 artifactId 查找物理文件路径。"""
    backend = LocalArtifactStorageBackend(artifact_storage_root())
    storage_key = backend.resolve_key(artifact_id)
    return backend.resolve_path(storage_key) if storage_key else None


def resolve_latest_by_file_name(file_name: str) -> Path | None:
    """在 Local 存储中查找同名文件的最新一份（历史工具兼容路径）。"""
    safe_name = _safe_file_name(file_name)
    matches = sorted(artifact_storage_root().rglob(f"*-{safe_name}"), key=lambda item: item.stat().st_mtime, reverse=True)
    return matches[0] if matches else None


def storage_key_for_path(path: Path) -> str:
    """把 Local 存储根目录内的绝对路径转换为 storageKey。"""
    return LocalArtifactStorageBackend(artifact_storage_root()).storage_key_for_path(path)


def cleanup_expired_artifacts(now: float | None = None) -> list[str]:
    """只清理显式调用的 Local 稳定对象；对象模式与迁移不会调用本方法。"""
    retention = artifact_retention_seconds()
    if retention <= 0:
        return []
    threshold = (now if now is not None else time.time()) - retention
    deleted: list[str] = []
    root = artifact_storage_root()
    for candidate in root.rglob("*"):
        if not candidate.is_file() or candidate.stat().st_mtime > threshold:
            continue
        deleted.append(storage_key_for_path(candidate))
        candidate.unlink(missing_ok=True)
    for directory in sorted((item for item in root.rglob("*") if item.is_dir()), key=lambda item: len(item.parts), reverse=True):
        try:
            directory.rmdir()
        except OSError:
            pass
    return deleted


def _storage_scope(scope: ArtifactStorageScope | ToolContext) -> ArtifactStorageScope:
    """统一接受显式 Scope 与 ToolContext 两种调用形式。"""
    return scope if isinstance(scope, ArtifactStorageScope) else scope_from_tool_context(scope)
