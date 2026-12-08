"""T-25：模型可见的产物短别名（与 Java ArtifactAlias 同算法）。"""

from __future__ import annotations

import hashlib

PREFIX = "artifact-"
HASH_CHARS = 12


def artifact_alias(artifact_id: str | None) -> str:
    if not artifact_id:
        return ""
    digest = hashlib.sha256(str(artifact_id).encode("utf-8")).hexdigest()
    return PREFIX + digest[:HASH_CHARS]
