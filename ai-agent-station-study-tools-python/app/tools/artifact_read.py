from pathlib import Path

from app.runtime.artifact_storage import resolve_artifact_id, resolve_storage_key, storage_key_for_path
from app.runtime.errors import ToolExecutionError
from app.runtime.models import ToolExecuteRequest, ToolExecuteResponse
from app.tools.base import BasePythonTool


MAX_READ_LIMIT = 5000
DEFAULT_READ_LIMIT = MAX_READ_LIMIT


class ArtifactReadTool(BasePythonTool):
    """按稳定 artifact 引用读取受控的 UTF-8 文本片段。"""

    name = "artifact_read"
    description = "按 storageKey 或 artifactId 分段读取已登记 artifact 的 UTF-8 文本内容。"

    def execute(self, request: ToolExecuteRequest) -> ToolExecuteResponse:
        try:
            target, storage_key = self._resolve_target(request)
            offset = self.optional_int_argument(request.arguments, "offset", 0, min_value=0)
            limit = self.optional_int_argument(request.arguments, "limit", DEFAULT_READ_LIMIT, min_value=1, max_value=MAX_READ_LIMIT)
            if not target.is_file():
                raise FileNotFoundError(storage_key)
            content = target.read_text(encoding="utf-8")
            returned = content[offset:offset + limit]
            next_offset = offset + len(returned)
            has_more = next_offset < len(content)
            artifact_id = self._artifact_id_from_name(target.name)

            return self.success(
                output=f"已读取 artifact：{target.name}\n{returned}",
                output_limit=limit,
                llm_observation=self._observation(target.name, storage_key, artifact_id, len(content), offset, returned, has_more, next_offset),
                structured={
                    "artifactId": artifact_id,
                    "storageKey": storage_key,
                    "fileName": target.name,
                    "artifactType": target.suffix.lstrip(".") or "text",
                    "contentLength": len(content),
                    "offset": offset,
                    "returnedLength": len(returned),
                    "hasMore": has_more,
                    "nextOffset": next_offset if has_more else None,
                },
                metadata={"contentLength": len(content), "offset": offset, "limit": limit, "hasMore": has_more},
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
        raise ToolExecutionError("invalid_argument", "请提供 storageKey 或 artifactId。")

    @staticmethod
    def _observation(file_name: str, storage_key: str, artifact_id: str | None, content_length: int,
                     offset: int, returned: str, has_more: bool, next_offset: int) -> str:
        lines = [
            f"已读取 artifact：{file_name}",
            f"artifactId: {artifact_id or 'unknown'}",
            f"storageKey: {storage_key}",
            f"内容总长度：{content_length} 字符；本次区间：{offset}-{next_offset}；返回：{len(returned)} 字符。",
            "",
            returned,
        ]
        if has_more:
            lines.append(f"\n尚有后续内容；继续读取请使用 offset={next_offset}，并保持 limit 不超过 {MAX_READ_LIMIT}。")
        else:
            lines.append("\n已到达 artifact 末尾。")
        return "\n".join(lines)

    @staticmethod
    def _optional(arguments: dict, key: str) -> str | None:
        value = arguments.get(key)
        return str(value).strip() if value is not None and str(value).strip() else None

    @staticmethod
    def _artifact_id_from_name(file_name: str) -> str | None:
        separator = file_name.find("-")
        return file_name[:separator] if separator > 0 else None
