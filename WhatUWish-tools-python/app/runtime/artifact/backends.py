"""Artifact 存储的 Local 与 S3-compatible 两个 Adapter 实现。

两个 Adapter 共享 ``paths.py`` 的 key/文件名规则，并在写入时执行原子发布与
可校验的元信息登记；对调用方只暴露 ``port.ArtifactStorageBackend`` 契约。
"""

from __future__ import annotations

import hashlib
import os
import shutil
from pathlib import Path, PurePosixPath
from typing import BinaryIO

from app.runtime.artifact.constants import LOCAL_STORAGE_TYPE, S3_STORAGE_TYPE
from app.runtime.artifact.models import (
    ArtifactStorageError,
    ArtifactStorageScope,
    ArtifactStoredContent,
    StoredArtifact,
)
from app.runtime.artifact.paths import (
    _guess_artifact_mime,
    _max_file_name_length,
    _normalize_local_storage_key,
    _normalize_s3_storage_key,
    _partition_limits,
    _safe_file_name,
    _safe_partition,
    _sha256,
    _temporary_target,
    _validate_artifact_id,
    build_s3_object_key,
)
from app.runtime.artifact.port import ArtifactStorageBackend
from app.runtime.artifact.settings import ArtifactStorageSettings


class LocalArtifactStorageBackend(ArtifactStorageBackend):
    """把 Artifact 写入本地受控根目录，路径布局为 session/run/artifactId-fileName。"""

    storage_type = LOCAL_STORAGE_TYPE

    def __init__(self, root: Path):
        """解析并创建存储根目录；所有 storageKey 都必须落在这个根目录之下。"""
        self.root = root.expanduser().resolve()
        self.root.mkdir(parents=True, exist_ok=True)

    def persist_bytes(self, content: bytes, file_name: str, scope: ArtifactStorageScope,
                      artifact_id: str) -> StoredArtifact:
        """先写同目录临时文件再原子替换，失败时不会留下半写产物。"""
        target, storage_key = self._target(file_name, scope, artifact_id)
        target.parent.mkdir(parents=True, exist_ok=True)
        temp_target = _temporary_target(target)
        try:
            temp_target.write_bytes(content)
            os.replace(temp_target, target)
        finally:
            temp_target.unlink(missing_ok=True)
        return self._stored(artifact_id, storage_key, target, file_name)

    def persist_file(self, source: Path, file_name: str, scope: ArtifactStorageScope,
                     artifact_id: str) -> StoredArtifact:
        """复制已有本地文件到受控目录，保留源文件的修改时间与权限位。"""
        if not source.is_file():
            raise FileNotFoundError(source)
        target, storage_key = self._target(file_name, scope, artifact_id)
        target.parent.mkdir(parents=True, exist_ok=True)
        temp_target = _temporary_target(target)
        try:
            shutil.copy2(source, temp_target)
            os.replace(temp_target, target)
        finally:
            temp_target.unlink(missing_ok=True)
        return self._stored(artifact_id, storage_key, target, file_name)

    def inspect(self, storage_key: str) -> ArtifactStoredContent:
        """校验 storageKey 并返回目标文件大小；文件缺失视为不可用。"""
        target = self.resolve_path(storage_key)
        if not target.is_file():
            raise ArtifactStorageError("Artifact 不存在或不可用。")
        return ArtifactStoredContent(size=target.stat().st_size)

    def read_range(self, storage_key: str, offset: int, limit: int) -> bytes:
        """按字节偏移读取片段；越界时返回空 bytes，由调用方决定是否继续。"""
        target = self.resolve_path(storage_key)
        if not target.is_file():
            raise ArtifactStorageError("Artifact 不存在或不可用。")
        with target.open("rb") as handle:
            handle.seek(offset)
            return handle.read(limit)

    def resolve_key(self, artifact_id: str) -> str | None:
        """在本地根目录中按 ``artifactId-*`` 查找，取修改时间最新的一个。"""
        safe_id = _validate_artifact_id(artifact_id)
        matches = sorted(self.root.rglob(f"{safe_id}-*"), key=lambda item: item.stat().st_mtime, reverse=True)
        return self.storage_key_for_path(matches[0]) if matches else None

    def remove(self, storage_key: str) -> None:
        """删除单个物理文件；仅供未登记账本对象的失败补偿调用。"""
        self.resolve_path(storage_key).unlink(missing_ok=True)

    def resolve_path(self, storage_key: str) -> Path:
        """把 storageKey 解析为根目录内的绝对路径，拒绝目录穿越与越界。"""
        normalized = _normalize_local_storage_key(storage_key)
        target = (self.root / normalized).resolve()
        if target != self.root and self.root not in target.parents:
            raise ArtifactStorageError("Artifact 不存在或不可用。")
        return target

    def storage_key_for_path(self, path: Path) -> str:
        """把根目录内的绝对路径反推为 POSIX storageKey。"""
        resolved = path.resolve()
        try:
            return resolved.relative_to(self.root).as_posix()
        except ValueError as exc:
            raise ArtifactStorageError("Artifact 路径不在受控存储中。") from exc

    def _target(self, raw_file_name: str, scope: ArtifactStorageScope, artifact_id: str) -> tuple[Path, str]:
        """计算本次写入的目标路径与 storageKey；文件名按剩余路径预算截断。"""
        session_limit, run_limit = _partition_limits(self.root)
        session_key = _safe_partition(scope.caller_scope or "anonymous-session", session_limit)
        run_key = _safe_partition(scope.execution_id or "anonymous-run", run_limit)
        directory = self.root / session_key / run_key
        safe_name = _safe_file_name(raw_file_name, _max_file_name_length(directory, artifact_id))
        storage_key = PurePosixPath(session_key, run_key, f"{artifact_id}-{safe_name}").as_posix()
        return directory / f"{artifact_id}-{safe_name}", storage_key

    def _stored(self, artifact_id: str, storage_key: str, target: Path,
                logical_file_name: str) -> StoredArtifact:
        """读取落盘后的大小与哈希，构造交给工具和 Ledger 的稳定引用。"""
        return StoredArtifact(
            artifact_id=artifact_id,
            storage_type=self.storage_type,
            storage_key=storage_key,
            storage_ref=storage_key,
            file_name=_safe_file_name(logical_file_name),
            file_size=target.stat().st_size,
            mime_type=_guess_artifact_mime(logical_file_name),
            file_hash=_sha256(target),
        )


class S3ArtifactStorageBackend(ArtifactStorageBackend):
    """把 Artifact 写入 S3 兼容对象存储，写入后立即 head 校验大小与元信息。"""

    storage_type = S3_STORAGE_TYPE

    def __init__(self, settings: ArtifactStorageSettings, client=None):
        """校验 S3 配置；测试可注入 client，生产使用 boto3 默认客户端。"""
        settings.validate_s3()
        self.settings = settings
        self.client = client or self._create_client(settings)

    def persist_bytes(self, content: bytes, file_name: str, scope: ArtifactStorageScope,
                      artifact_id: str) -> StoredArtifact:
        """上传内存字节并通过 head_object 校验，任何异常都收敛为受控错误。"""
        del scope
        file_hash = hashlib.sha256(content).hexdigest()
        mime_type = _guess_artifact_mime(file_name)
        storage_key = build_s3_object_key(artifact_id, self.settings.s3_prefix)
        try:
            self.client.put_object(
                Bucket=self.settings.s3_bucket,
                Key=storage_key,
                Body=content,
                ContentLength=len(content),
                ContentType=mime_type,
                Metadata=_s3_metadata(artifact_id, mime_type, file_hash),
            )
            self._verify_upload(storage_key, artifact_id, len(content), mime_type, file_hash)
        except Exception as exc:
            raise ArtifactStorageError("S3 Artifact 写入或校验失败。") from exc
        return self._stored(artifact_id, storage_key, file_name, len(content), mime_type, file_hash)

    def persist_file(self, source: Path, file_name: str, scope: ArtifactStorageScope,
                     artifact_id: str) -> StoredArtifact:
        """流式上传本地文件，避免大文件整体读入内存。"""
        del scope
        if not source.is_file():
            raise FileNotFoundError(source)
        file_size = source.stat().st_size
        file_hash = _sha256(source)
        mime_type = _guess_artifact_mime(file_name)
        storage_key = build_s3_object_key(artifact_id, self.settings.s3_prefix)
        try:
            with source.open("rb") as handle:
                self.client.upload_fileobj(
                    handle,
                    self.settings.s3_bucket,
                    storage_key,
                    ExtraArgs={
                        "ContentType": mime_type,
                        "Metadata": _s3_metadata(artifact_id, mime_type, file_hash),
                    },
                )
            self._verify_upload(storage_key, artifact_id, file_size, mime_type, file_hash)
        except Exception as exc:
            raise ArtifactStorageError("S3 Artifact 写入或校验失败。") from exc
        return self._stored(artifact_id, storage_key, file_name, file_size, mime_type, file_hash)

    def inspect(self, storage_key: str) -> ArtifactStoredContent:
        """校验 storageKey 布局后读取对象大小。"""
        key = _normalize_s3_storage_key(storage_key, self.settings.s3_prefix)
        try:
            response = self.client.head_object(Bucket=self.settings.s3_bucket, Key=key)
            return ArtifactStoredContent(size=int(response["ContentLength"]))
        except Exception as exc:
            raise ArtifactStorageError("Artifact 不存在或对象存储不可用。") from exc

    def read_range(self, storage_key: str, offset: int, limit: int) -> bytes:
        """通过 HTTP Range 读取片段，并确保响应 Body 被关闭。"""
        key = _normalize_s3_storage_key(storage_key, self.settings.s3_prefix)
        if offset < 0 or limit <= 0:
            raise ArtifactStorageError("Artifact 读取范围无效。")
        try:
            response = self.client.get_object(
                Bucket=self.settings.s3_bucket,
                Key=key,
                Range=f"bytes={offset}-{offset + limit - 1}",
            )
            body: BinaryIO = response["Body"]
            try:
                return body.read(limit)
            finally:
                body.close()
        except Exception as exc:
            raise ArtifactStorageError("Artifact 不存在或对象存储不可用。") from exc

    def resolve_key(self, artifact_id: str) -> str | None:
        """S3 的对象 key 是确定性拼装，无需探测存在性。"""
        return build_s3_object_key(artifact_id, self.settings.s3_prefix)

    def remove(self, storage_key: str) -> None:
        """删除单个对象；仅供未登记账本对象的失败补偿调用。"""
        key = _normalize_s3_storage_key(storage_key, self.settings.s3_prefix)
        try:
            self.client.delete_object(Bucket=self.settings.s3_bucket, Key=key)
        except Exception as exc:
            raise ArtifactStorageError("S3 Artifact 清理失败。") from exc

    def _verify_upload(self, storage_key: str, artifact_id: str, expected_size: int,
                       mime_type: str, file_hash: str) -> None:
        """head 校验上传结果的大小与自定义 metadata，防止静默截断。"""
        response = self.client.head_object(Bucket=self.settings.s3_bucket, Key=storage_key)
        metadata = {str(key).lower(): str(value) for key, value in (response.get("Metadata") or {}).items()}
        if int(response.get("ContentLength", -1)) != expected_size:
            raise ArtifactStorageError("S3 Artifact 大小校验失败。")
        expected = _s3_metadata(artifact_id, mime_type, file_hash)
        if any(metadata.get(key) != value for key, value in expected.items()):
            raise ArtifactStorageError("S3 Artifact metadata 校验失败。")

    def _stored(self, artifact_id: str, storage_key: str, file_name: str, file_size: int,
                mime_type: str, file_hash: str) -> StoredArtifact:
        """构造交给工具和 Ledger 的稳定引用；S3 不返回本地路径。"""
        return StoredArtifact(
            artifact_id=artifact_id,
            storage_type=self.storage_type,
            storage_key=storage_key,
            storage_ref=storage_key,
            file_name=_safe_file_name(file_name),
            file_size=file_size,
            mime_type=mime_type,
            file_hash=file_hash,
        )

    @staticmethod
    def _create_client(settings: ArtifactStorageSettings):
        """延迟导入 boto3，使未启用 S3 的部署无需安装对象存储依赖。"""
        import boto3
        from botocore.config import Config

        return boto3.client(
            "s3",
            endpoint_url=settings.s3_endpoint,
            region_name=settings.s3_region,
            aws_access_key_id=settings.s3_access_key,
            aws_secret_access_key=settings.s3_secret_key,
            config=Config(
                connect_timeout=settings.s3_connect_timeout_seconds,
                read_timeout=settings.s3_read_timeout_seconds,
                retries={"max_attempts": 3, "mode": "standard"},
                s3={"addressing_style": "path" if settings.s3_path_style else "virtual"},
            ),
        )


def _s3_metadata(artifact_id: str, mime_type: str, file_hash: str) -> dict[str, str]:
    """S3 自定义 metadata 使用小写键，便于跨实现统一比较。"""
    return {"artifactid": artifact_id, "mimetype": mime_type, "sha256": file_hash}
