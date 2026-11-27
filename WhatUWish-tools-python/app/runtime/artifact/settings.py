"""Artifact 存储的配置加载、校验与默认值。

配置来源优先级由 ``load_application_configuration`` 统一裁决：可提交 YAML →
本机覆盖 → 环境变量。本模块只解释 ``artifact-storage`` 段，不持有任何运行时
Backend 实例，因此可以被单独测试和重新加载。
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Mapping

from app.runtime.artifact.constants import (
    DEFAULT_ARTIFACT_STORAGE_ROOT,
    DEFAULT_S3_CONNECT_TIMEOUT_SECONDS,
    DEFAULT_S3_READ_TIMEOUT_SECONDS,
    DEFAULT_S3_REGION,
    LOCAL_STORAGE_TYPE,
    S3_STORAGE_TYPE,
)
from app.runtime.artifact.models import ArtifactStorageError
from app.runtime.artifact.paths import _normalize_object_prefix
from app.runtime.configuration import config_section, load_application_configuration


@dataclass(frozen=True)
class ArtifactStorageSettings:
    """一次解析完成的 Artifact 存储配置快照。

    该对象同时作为 ``ArtifactStorageRuntime`` 的缓存键：配置不变时复用 Backend
    连接，配置变化时由 ``reset_artifact_storage_runtime`` 显式失效。
    """

    # 当前生效的存储类型：local_artifact_storage 或 s3_object_storage。
    active_type: str
    # Local Backend 的稳定存储根目录（已解析为绝对路径）。
    local_root: str
    # S3 Backend 是否启用；active_type 为 S3 时必须为 True。
    s3_enabled: bool
    # S3 兼容服务地址，例如 MinIO 的 http://127.0.0.1:9000。
    s3_endpoint: str
    # S3 bucket 名称。
    s3_bucket: str
    # S3 区域；MinIO 通常忽略，但 boto3 需要该字段。
    s3_region: str
    # True 时使用 path-style 访问，兼容 MinIO 等自建对象存储。
    s3_path_style: bool
    # 访问凭证；只应从本机配置或部署环境读取，不进入日志与 ledger。
    s3_access_key: str
    # 秘密凭证；同上，禁止回显。
    s3_secret_key: str
    # 对象 key 前缀；已校验为安全的 POSIX 相对路径。
    s3_prefix: str
    # 连接超时秒数。
    s3_connect_timeout_seconds: int
    # 读取超时秒数。
    s3_read_timeout_seconds: int

    @classmethod
    def from_environment(cls) -> "ArtifactStorageSettings":
        """保留给显式环境集成测试和旧部署入口的兼容构造方式。"""
        values = {
            "type": os.getenv("AI_AGENT_ARTIFACT_STORAGE_TYPE", ""),
            "local-root": os.getenv("AI_AGENT_ARTIFACT_STORAGE_DIR", ""),
            "s3-enabled": os.getenv("AI_AGENT_ARTIFACT_S3_ENABLED", ""),
            "s3-endpoint": os.getenv("AI_AGENT_ARTIFACT_S3_ENDPOINT", ""),
            "s3-bucket": os.getenv("AI_AGENT_ARTIFACT_S3_BUCKET", ""),
            "s3-region": os.getenv("AI_AGENT_ARTIFACT_S3_REGION", ""),
            "s3-path-style": os.getenv("AI_AGENT_ARTIFACT_S3_PATH_STYLE", ""),
            "s3-access-key": os.getenv("AI_AGENT_ARTIFACT_S3_ACCESS_KEY", ""),
            "s3-secret-key": os.getenv("AI_AGENT_ARTIFACT_S3_SECRET_KEY", ""),
            "s3-prefix": os.getenv("AI_AGENT_ARTIFACT_S3_PREFIX", ""),
            "s3-connect-timeout-seconds": os.getenv("AI_AGENT_ARTIFACT_S3_CONNECT_TIMEOUT_SECONDS", ""),
            "s3-read-timeout-seconds": os.getenv("AI_AGENT_ARTIFACT_S3_READ_TIMEOUT_SECONDS", ""),
        }
        return cls._from_values(values)

    @classmethod
    def load(cls) -> "ArtifactStorageSettings":
        """从统一 YAML/本机覆盖/环境变量合并配置加载正式 Storage 运行时。"""
        return cls.from_configuration(load_application_configuration())

    @classmethod
    def from_configuration(cls, configuration: Mapping[str, Any]) -> "ArtifactStorageSettings":
        """只读取整份配置中的 ``artifact-storage`` 段。"""
        return cls._from_values(config_section(configuration, "artifact-storage"))

    @classmethod
    def _from_values(cls, values: Mapping[str, Any]) -> "ArtifactStorageSettings":
        """把原始键值解析为强类型配置；字段缺失时回退安全默认值。"""
        active_type = _configured_text(values, "type", LOCAL_STORAGE_TYPE)
        if active_type not in {LOCAL_STORAGE_TYPE, S3_STORAGE_TYPE}:
            raise ArtifactStorageError("Artifact storage type 配置无效。")
        enabled_default = active_type == S3_STORAGE_TYPE
        s3_enabled = _configured_bool(values, "s3-enabled", enabled_default)
        if active_type == S3_STORAGE_TYPE and not s3_enabled:
            raise ArtifactStorageError("S3 Artifact storage 未启用。")
        settings = cls(
            active_type=active_type,
            local_root=str(_configured_storage_root(_configured_text(values, "local-root", ""))),
            s3_enabled=s3_enabled,
            s3_endpoint=_configured_text(values, "s3-endpoint", ""),
            s3_bucket=_configured_text(values, "s3-bucket", ""),
            s3_region=_configured_text(values, "s3-region", DEFAULT_S3_REGION),
            s3_path_style=_configured_bool(values, "s3-path-style", True),
            s3_access_key=_configured_text(values, "s3-access-key", ""),
            s3_secret_key=_configured_text(values, "s3-secret-key", ""),
            s3_prefix=_normalize_object_prefix(_configured_text(values, "s3-prefix", "")),
            s3_connect_timeout_seconds=_configured_positive_int(
                values, "s3-connect-timeout-seconds", DEFAULT_S3_CONNECT_TIMEOUT_SECONDS
            ),
            s3_read_timeout_seconds=_configured_positive_int(
                values, "s3-read-timeout-seconds", DEFAULT_S3_READ_TIMEOUT_SECONDS
            ),
        )
        if settings.s3_enabled:
            settings.validate_s3()
        return settings

    def validate_s3(self) -> None:
        """启用 S3 时强制校验必要字段；错误消息不包含任何凭证值。"""
        if not self.s3_endpoint or not self.s3_bucket or not self.s3_access_key or not self.s3_secret_key:
            raise ArtifactStorageError("S3 Artifact storage 必要配置不完整。")
        if not self.s3_endpoint.startswith(("http://", "https://")):
            raise ArtifactStorageError("S3 Artifact storage endpoint 配置无效。")


def _configured_storage_root(configured: str) -> Path:
    """解析本地存储根目录，并确保它在配置加载阶段就已存在。"""
    root = Path(configured).expanduser() if configured else DEFAULT_ARTIFACT_STORAGE_ROOT
    root.mkdir(parents=True, exist_ok=True)
    return root.resolve()


def _configured_text(values: Mapping[str, Any], key: str, default: str) -> str:
    """读取去空白后的字符串配置；空值回退默认值。"""
    value = str(values.get(key, "")).strip()
    return value or default


def _configured_bool(values: Mapping[str, Any], key: str, default: bool) -> bool:
    """解析多种常见布尔写法；非法值直接报配置错误，不做静默降级。"""
    raw = values.get(key)
    if raw is None or not str(raw).strip():
        return default
    if isinstance(raw, bool):
        return raw
    normalized = str(raw).strip().lower()
    if normalized in {"true", "1", "yes", "on"}:
        return True
    if normalized in {"false", "0", "no", "off"}:
        return False
    raise ArtifactStorageError(f"Artifact storage {key} 必须是布尔值。")


def _configured_positive_int(values: Mapping[str, Any], key: str, default: int) -> int:
    """解析正整数配置；0、负数和非数字都视为配置错误。"""
    raw = values.get(key)
    if raw is None or not str(raw).strip():
        return default
    try:
        value = int(raw)
    except ValueError as exc:
        raise ArtifactStorageError(f"Artifact storage {key} 必须是正整数。") from exc
    if value <= 0:
        raise ArtifactStorageError(f"Artifact storage {key} 必须是正整数。")
    return value
