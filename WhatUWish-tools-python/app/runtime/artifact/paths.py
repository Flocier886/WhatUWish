"""Artifact 存储 key、文件名与路径约束的统一实现。

Local 与 S3 两个 Backend 共用这里的规则，避免同一份 storageKey 在两种存储下
出现不同的长度、分区或路径穿越行为；这些函数只做格式校验，不产生业务语义。
"""

from __future__ import annotations

import hashlib
import mimetypes
import re
from pathlib import Path, PurePosixPath
from uuid import uuid4

from app.runtime.artifact.constants import MAX_STORAGE_PATH_LENGTH, TEMP_FILE_NAME_LENGTH
from app.runtime.artifact.models import ArtifactStorageError


def build_s3_object_key(artifact_id: str, optional_prefix: str = "") -> str:
    """构造 S3 对象 key；版本段固定为 v1，便于后续迁移时区分布局。"""
    safe_id = _validate_artifact_id(artifact_id)
    prefix = _normalize_object_prefix(optional_prefix)
    parts = [part for part in (prefix, "v1", "artifacts", safe_id, "content") if part]
    return "/".join(parts)


def _temporary_target(target: Path) -> Path:
    """为原子写入生成同目录临时文件，避免跨盘 replace 或半写文件。"""
    return target.parent / f".{uuid4().hex}.tmp"


def _sha256(target: Path) -> str:
    """分块计算文件哈希，避免大文件一次性读入内存。"""
    digest = hashlib.sha256()
    with target.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _safe_file_name(raw_file_name: str, max_length: int | None = None) -> str:
    """只保留文件名本身，并按需截断扩展名前的部分。"""
    name = Path(raw_file_name).name.strip() or "artifact.bin"
    if max_length is None or len(name) <= max_length:
        return name
    suffix = Path(name).suffix
    base_length = max_length - len(suffix)
    return name[:max_length] if base_length <= 0 else name[:base_length] + suffix


def _guess_artifact_mime(file_name: str) -> str:
    """统一跨平台 MIME；Windows 可能把 CSV 错认作旧 Excel 二进制文件。"""
    if Path(file_name).suffix.lower() == ".csv":
        return "text/csv"
    return mimetypes.guess_type(file_name)[0] or "application/octet-stream"


def _safe_partition(value: str, max_length: int = 80) -> str:
    """把 sessionId / runId 转为路径安全分区名；超长时追加哈希保持可区分。"""
    normalized = "".join(char if char.isalnum() or char in {"-", "_"} else "-" for char in value.strip()) or "unknown"
    if len(normalized) <= max_length:
        return normalized
    digest = hashlib.sha256(normalized.encode("utf-8")).hexdigest()[:8]
    if max_length <= len(digest):
        return digest[:max_length]
    return normalized[:max_length - len(digest) - 1] + "-" + digest


def _partition_limits(root: Path) -> tuple[int, int]:
    """按存储根目录长度，把剩余路径预算平均分给 session 与 run 两级分区。"""
    budget = MAX_STORAGE_PATH_LENGTH - len(str(root)) - TEMP_FILE_NAME_LENGTH - 3
    if budget < 2:
        raise ArtifactStorageError("Artifact storage root 路径过长。")
    session_limit = budget // 2
    return session_limit, budget - session_limit


def _max_file_name_length(directory: Path, artifact_id: str) -> int:
    """计算当前运行分区下还能容纳的文件名长度，保证临时文件也落在上限内。"""
    if len(str(directory)) + TEMP_FILE_NAME_LENGTH + 1 > MAX_STORAGE_PATH_LENGTH:
        raise ArtifactStorageError("Artifact storage 运行分区路径过长。")
    available = MAX_STORAGE_PATH_LENGTH - len(str(directory)) - len(artifact_id) - 2
    if available <= 0:
        raise ArtifactStorageError("Artifact storage 运行分区路径过长。")
    return available


def _normalize_local_storage_key(storage_key: str) -> Path:
    """校验并转换 Local storageKey，拒绝绝对路径与任何 .. 穿越。"""
    raw = PurePosixPath(storage_key.replace("\\", "/"))
    if raw.is_absolute() or any(part in {"", ".", ".."} for part in raw.parts):
        raise ArtifactStorageError("Artifact storageKey 无效。")
    return Path(*raw.parts)


def _normalize_object_prefix(prefix: str) -> str:
    """校验 S3 对象前缀；拒绝反斜杠、绝对路径与点段。"""
    value = (prefix or "").strip()
    if not value:
        return ""
    if "\\" in value or value.startswith("/") or value.endswith("/"):
        raise ArtifactStorageError("S3 Artifact prefix 配置无效。")
    parts = PurePosixPath(value).parts
    if any(part in {"", ".", ".."} for part in parts):
        raise ArtifactStorageError("S3 Artifact prefix 配置无效。")
    return "/".join(parts)


def _normalize_s3_storage_key(storage_key: str, prefix: str) -> str:
    """校验 S3 storageKey 必须符合当前前缀下的 v1/artifacts/<id>/content 布局。"""
    value = (storage_key or "").strip()
    if "\\" in value or value.startswith("/"):
        raise ArtifactStorageError("S3 Artifact storageKey 无效。")
    parts = PurePosixPath(value).parts
    expected_prefix = PurePosixPath(prefix).parts if prefix else ()
    if len(parts) != len(expected_prefix) + 4 or tuple(parts[:len(expected_prefix)]) != expected_prefix:
        raise ArtifactStorageError("S3 Artifact storageKey 无效。")
    version, artifact_segment, artifact_id, content = parts[len(expected_prefix):]
    if version != "v1" or artifact_segment != "artifacts" or content != "content":
        raise ArtifactStorageError("S3 Artifact storageKey 无效。")
    _validate_artifact_id(artifact_id)
    return value


def _validate_artifact_id(artifact_id: str) -> str:
    """限制 artifactId 字符集，防止它逃逸出目录或对象 key 段。"""
    value = (artifact_id or "").strip()
    if re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,127}", value) is None:
        raise ArtifactStorageError("artifactId 无效。")
    return value
