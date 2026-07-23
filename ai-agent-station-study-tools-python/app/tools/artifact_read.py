from pathlib import Path

from app.runtime.artifact_storage import artifact_preview_limit, resolve_artifact_id, resolve_latest_by_file_name, resolve_storage_key, storage_key_for_path
from app.runtime.context import DEFAULT_CONTENT_PREVIEW_LIMIT, ensure_artifact_dir
from app.runtime.errors import ToolExecutionError
from app.runtime.models import ToolExecuteRequest, ToolExecuteResponse
from app.tools.base import BasePythonTool
from app.tools.observation import content_observation


DEFAULT_CONTENT_PREVIEW_LIMIT = artifact_preview_limit()


class ArtifactReadTool(BasePythonTool):
    """按稳定引用读取 Python 工具已保存的 artifact。"""

    name = "artifact_read"
    description = "按 storageKey 或 artifactId 读取已保存 artifact 的受控内容预览。"

    def execute(self, request: ToolExecuteRequest) -> ToolExecuteResponse:
        try:
            target, storage_key = self._resolve_target(request)
            if not target.is_file():
                raise FileNotFoundError(storage_key)
            content = target.read_text(encoding="utf-8")
            return self.success(
                output=f"已读取产物 {target.name}\n{content[:DEFAULT_CONTENT_PREVIEW_LIMIT]}",
                llm_observation=content_observation(
                    title="已读取产物",
                    path=storage_key,
                    content=content,
                    limit=DEFAULT_CONTENT_PREVIEW_LIMIT,
                    next_step="该内容来自已登记 artifact；可继续基于 storageKey 读取，不会生成新的 artifact。",
                ),
                structured={
                    "artifactId": self._artifact_id_from_name(target.name),
                    "storageKey": storage_key,
                    "fileName": target.name,
                    "artifactType": target.suffix.lstrip(".") or "text",
                    "previewLength": min(len(content), DEFAULT_CONTENT_PREVIEW_LIMIT),
                    "content": content,
                },
                metadata={"length": len(content), "truncated": len(content) > DEFAULT_CONTENT_PREVIEW_LIMIT},
            )
        except ToolExecutionError as exc:
            return self.failure(exc.error_code, exc.error_message)
        except (FileNotFoundError, ValueError):
            return self.failure(
                "artifact_not_found",
                "未找到指定 artifact。",
                llm_observation="产物读取失败：storageKey 或 artifactId 不存在、已删除，或不在受控 artifact storage 中。",
            )
        except UnicodeDecodeError:
            return self.failure(
                "unsupported_encoding",
                "当前 artifact 不是 UTF-8 文本，无法直接返回正文预览。",
                llm_observation="产物读取失败：当前 artifact 不是 UTF-8 文本，请使用适合其类型的读取工具。",
            )

    def _resolve_target(self, request: ToolExecuteRequest) -> tuple[Path, str]:
        storage_key = self._optional(request.arguments, "storageKey")
        artifact_id = self._optional(request.arguments, "artifactId")
        if storage_key:
            return resolve_storage_key(storage_key), storage_key
        if artifact_id:
            target = resolve_artifact_id(artifact_id)
            if target is None:
                raise FileNotFoundError(artifact_id)
            return target, storage_key_for_path(target)

        # 兼容已存在的调用，但只允许受控 artifact 根目录内的相对引用。
        raw_path = self._optional(request.arguments, "path")
        artifact_name = self._optional(request.arguments, "name")
        if raw_path:
            target = self._resolve_legacy_path(raw_path)
            if target is not None:
                return target, storage_key_for_path(target)
        if artifact_name:
            stable_target = resolve_latest_by_file_name(artifact_name)
            if stable_target is not None:
                return stable_target, storage_key_for_path(stable_target)
            candidates = sorted(
                ensure_artifact_dir().glob(f"*-{Path(artifact_name).name}"),
                key=lambda item: item.stat().st_mtime,
                reverse=True,
            )
            if candidates:
                # 旧目录中的文件只能作为兼容读取，不会被重新声明为 artifact。
                return candidates[0], str(candidates[0])
        raise ToolExecutionError("invalid_argument", "请提供 storageKey 或 artifactId；旧的 path/name 仅用于兼容读取。")

    def _resolve_legacy_path(self, raw_path: str) -> Path | None:
        try:
            target = resolve_storage_key(raw_path)
            return target if target.is_file() else None
        except ValueError:
            return None

    def _optional(self, arguments: dict, key: str) -> str | None:
        value = arguments.get(key)
        return str(value).strip() if value is not None and str(value).strip() else None

    def _artifact_id_from_name(self, file_name: str) -> str | None:
        separator = file_name.find("-")
        return file_name[:separator] if separator > 0 else None
