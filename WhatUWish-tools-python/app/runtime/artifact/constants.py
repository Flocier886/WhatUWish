"""Artifact 存储模块共用的常量与默认值。

这里只放不依赖任何工具语义的存储级常量：存储类型名、默认根目录、
S3 连接默认值，以及 Windows 路径与原子写入的固定预算。
"""

from __future__ import annotations

from pathlib import Path


# 存储类型随 Artifact descriptor 交给 Java Ledger，值本身是跨端协议的一部分。
LOCAL_STORAGE_TYPE = "local_artifact_storage"
S3_STORAGE_TYPE = "s3_object_storage"

# 当前文件位于 app/runtime/artifact/constants.py，向上三层是 Python 工具工程根目录。
ROOT_DIR = Path(__file__).resolve().parents[3]
WORKSPACE_ROOT = ROOT_DIR.parent.resolve()
DEFAULT_ARTIFACT_STORAGE_ROOT = WORKSPACE_ROOT / "data" / "artifact-storage"

# 未显式配置时保留 7 天；0 表示关闭过期清理。
DEFAULT_ARTIFACT_RETENTION_SECONDS = 7 * 24 * 60 * 60
# 旧本地预览预算；正式 artifact_read 已使用自己的固定分段上限。
DEFAULT_ARTIFACT_PREVIEW_LIMIT = 4000

DEFAULT_S3_REGION = "us-east-1"
DEFAULT_S3_CONNECT_TIMEOUT_SECONDS = 5
DEFAULT_S3_READ_TIMEOUT_SECONDS = 30

# Windows 路径上限保守取 240，并为原子写入的临时文件名预留固定长度。
MAX_STORAGE_PATH_LENGTH = 240
TEMP_FILE_NAME_LENGTH = 37
