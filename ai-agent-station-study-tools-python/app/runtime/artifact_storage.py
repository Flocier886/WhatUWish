"""Python 工具侧真实 artifact 文件的稳定存储。"""

from __future__ import annotations

import hashlib
import mimetypes
import os
import shutil
import time
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from uuid import uuid4

from app.runtime.models import ToolContext


ROOT_DIR = Path(__file__).resolve().parents[2]
WORKSPACE_ROOT = ROOT_DIR.parent.resolve()
DEFAULT_ARTIFACT_STORAGE_ROOT = WORKSPACE_ROOT / "data" / "artifact-storage"
DEFAULT_ARTIFACT_RETENTION_SECONDS = 7 * 24 * 60 * 60
DEFAULT_ARTIFACT_PREVIEW_LIMIT = 4000
MAX_STORAGE_PATH_LENGTH = 240
TEMP_FILE_NAME_LENGTH = 37


@dataclass(frozen=True)
class StoredArtifact:
    artifact_id: str
    storage_key: str
    storage_ref: str
    file_name: str
    file_size: int
    mime_type: str
    file_hash: str


@dataclass(frozen=True)
class ArtifactStorageScope:
    """artifact 的独立存储分区。

    Rich Tool 只需要一次执行和可选调用方分区，不应被通用工具协议的
    ``ToolContext`` 反向约束。旧工具仍可通过 ``scope_from_tool_context``
    映射到本对象，因此物理存储实现只保留一份。
    """

    execution_id: str
    caller_scope: str | None = None


def scope_from_tool_context(context: ToolContext) -> ArtifactStorageScope:
    """将旧通用工具上下文收敛为存储 scope，作为迁移兼容入口。"""
    return ArtifactStorageScope(
        execution_id=context.run_id or context.request_id or "anonymous-run",
        caller_scope=context.session_id or "anonymous-session",
    )


def artifact_storage_root() -> Path:
    configured = os.getenv("AI_AGENT_ARTIFACT_STORAGE_DIR", "").strip()
    root = Path(configured).expanduser() if configured else DEFAULT_ARTIFACT_STORAGE_ROOT
    root.mkdir(parents=True, exist_ok=True)
    return root.resolve()


def artifact_retention_seconds() -> int:
    raw_value = os.getenv("AI_AGENT_ARTIFACT_RETENTION_SECONDS", "").strip()
    if not raw_value:
        return DEFAULT_ARTIFACT_RETENTION_SECONDS
    try:
        return max(0, int(raw_value))
    except ValueError:
        return DEFAULT_ARTIFACT_RETENTION_SECONDS


def artifact_preview_limit() -> int:
    raw_value = os.getenv("AI_AGENT_ARTIFACT_PREVIEW_LIMIT", "").strip()
    if not raw_value:
        return DEFAULT_ARTIFACT_PREVIEW_LIMIT
    try:
        return min(100_000, max(1, int(raw_value)))
    except ValueError:
        return DEFAULT_ARTIFACT_PREVIEW_LIMIT


def persist_text(content: str, file_name: str, scope: ArtifactStorageScope | ToolContext) -> StoredArtifact:
    return persist_bytes(content.encode("utf-8"), file_name, scope)


def persist_file(source: Path, file_name: str | None, scope: ArtifactStorageScope | ToolContext) -> StoredArtifact:
    if not source.is_file():
        raise FileNotFoundError(source)
    artifact_id, target, storage_key = _target(file_name or source.name, _storage_scope(scope))
    target.parent.mkdir(parents=True, exist_ok=True)
    temp_target = _temporary_target(target)
    shutil.copy2(source, temp_target)
    os.replace(temp_target, target)
    return _stored(artifact_id, storage_key, target, file_name or source.name)


def persist_bytes(content: bytes, file_name: str, scope: ArtifactStorageScope | ToolContext) -> StoredArtifact:
    artifact_id, target, storage_key = _target(file_name, _storage_scope(scope))
    target.parent.mkdir(parents=True, exist_ok=True)
    temp_target = _temporary_target(target)
    temp_target.write_bytes(content)
    os.replace(temp_target, target)
    return _stored(artifact_id, storage_key, target, file_name)


def resolve_storage_key(storage_key: str) -> Path:
    normalized = _normalize_storage_key(storage_key)
    root = artifact_storage_root()
    target = (root / normalized).resolve()
    if target != root and root not in target.parents:
        raise ValueError("storageKey is outside artifact storage")
    return target


def resolve_artifact_id(artifact_id: str) -> Path | None:
    safe_id = artifact_id.strip()
    if not safe_id or any(part in safe_id for part in ("/", "\\", "..")):
        return None
    matches = sorted(artifact_storage_root().rglob(f"{safe_id}-*"), key=lambda item: item.stat().st_mtime, reverse=True)
    return matches[0] if matches else None


def resolve_latest_by_file_name(file_name: str) -> Path | None:
    safe_name = _safe_file_name(file_name)
    matches = sorted(artifact_storage_root().rglob(f"*-{safe_name}"), key=lambda item: item.stat().st_mtime, reverse=True)
    return matches[0] if matches else None


def storage_key_for_path(path: Path) -> str:
    root = artifact_storage_root()
    resolved = path.resolve()
    try:
        return resolved.relative_to(root).as_posix()
    except ValueError as exc:
        raise ValueError("artifact path is outside artifact storage") from exc


def cleanup_expired_artifacts(now: float | None = None) -> list[str]:
    """仅清理超过保留期的稳定对象，run 收尾不应调用本方法。"""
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
    return scope if isinstance(scope, ArtifactStorageScope) else scope_from_tool_context(scope)


def _target(raw_file_name: str, scope: ArtifactStorageScope) -> tuple[str, Path, str]:
    artifact_id = uuid4().hex
    root = artifact_storage_root()
    session_limit, run_limit = _partition_limits(root)
    session_key = _safe_partition(scope.caller_scope or "anonymous-session", session_limit)
    run_key = _safe_partition(scope.execution_id or "anonymous-run", run_limit)
    directory = root / session_key / run_key
    safe_name = _safe_file_name(raw_file_name, _max_file_name_length(directory, artifact_id))
    storage_key = PurePosixPath(session_key, run_key, f"{artifact_id}-{safe_name}").as_posix()
    return artifact_id, directory / f"{artifact_id}-{safe_name}", storage_key


def _temporary_target(target: Path) -> Path:
    return target.parent / f".{uuid4().hex}.tmp"


def _stored(artifact_id: str, storage_key: str, target: Path, logical_file_name: str) -> StoredArtifact:
    return StoredArtifact(
        artifact_id=artifact_id,
        storage_key=storage_key,
        storage_ref=storage_key,
        file_name=_safe_file_name(logical_file_name),
        file_size=target.stat().st_size,
        mime_type=mimetypes.guess_type(target.name)[0] or "application/octet-stream",
        file_hash=_sha256(target),
    )


def _sha256(target: Path) -> str:
    digest = hashlib.sha256()
    with target.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _safe_file_name(raw_file_name: str, max_length: int | None = None) -> str:
    name = Path(raw_file_name).name.strip()
    name = name or "artifact.bin"
    if max_length is None or len(name) <= max_length:
        return name
    suffix = Path(name).suffix
    base_length = max_length - len(suffix)
    if base_length <= 0:
        return name[:max_length]
    return name[:base_length] + suffix


def _safe_partition(value: str, max_length: int = 80) -> str:
    normalized = "".join(char if char.isalnum() or char in {"-", "_"} else "-" for char in value.strip())
    normalized = normalized or "unknown"
    if len(normalized) <= max_length:
        return normalized
    digest = hashlib.sha256(normalized.encode("utf-8")).hexdigest()[:8]
    if max_length <= len(digest):
        return digest[:max_length]
    return normalized[:max_length - len(digest) - 1] + "-" + digest


def _partition_limits(root: Path) -> tuple[int, int]:
    budget = MAX_STORAGE_PATH_LENGTH - len(str(root)) - TEMP_FILE_NAME_LENGTH - 3
    if budget < 2:
        raise ValueError("artifact storage root is too long")
    session_limit = budget // 2
    return session_limit, budget - session_limit


def _max_file_name_length(directory: Path, artifact_id: str) -> int:
    if len(str(directory)) + TEMP_FILE_NAME_LENGTH + 1 > MAX_STORAGE_PATH_LENGTH:
        raise ValueError("artifact storage root and runtime partitions are too long")
    available = MAX_STORAGE_PATH_LENGTH - len(str(directory)) - len(artifact_id) - 2
    if available <= 0:
        raise ValueError("artifact storage root and runtime partitions are too long")
    return available


def _normalize_storage_key(storage_key: str) -> Path:
    raw = PurePosixPath(storage_key.replace("\\", "/"))
    if raw.is_absolute() or any(part in {"", ".", ".."} for part in raw.parts):
        raise ValueError("invalid storageKey")
    return Path(*raw.parts)
