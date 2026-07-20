from pathlib import Path

from app.runtime.context import DEFAULT_CONTENT_PREVIEW_LIMIT, ensure_artifact_dir
from app.runtime.errors import ToolExecutionError
from app.runtime.models import ToolExecuteRequest, ToolExecuteResponse
from app.tools.base import BasePythonTool
from app.tools.observation import content_observation


class ArtifactReadTool(BasePythonTool):
    """读取 Python 工具层已经保存的产物。"""

    name = "artifact_read"
    description = "读取已保存产物的内容与元信息，支持按路径或名称读取。"

    def execute(self, request: ToolExecuteRequest) -> ToolExecuteResponse:
        try:
            raw_path = request.arguments.get("path")
            artifact_name = request.arguments.get("name")
            if not raw_path and not artifact_name:
                raise ToolExecutionError("invalid_argument", "path 和 name 至少需要提供一个")

            target = self._resolve_artifact_target(str(raw_path).strip() if raw_path else None, str(artifact_name).strip() if artifact_name else None)
            content = target.read_text(encoding="utf-8")
            preview = content[:DEFAULT_CONTENT_PREVIEW_LIMIT]

            return self.success(
                output=f"已读取产物 {target.name}\n{preview}",
                llm_observation=content_observation(
                    title="已读取产物",
                    path=str(target),
                    content=content,
                    limit=DEFAULT_CONTENT_PREVIEW_LIMIT,
                    next_step="如需完整产物，请按路径继续读取或在后续 artifact/ledger 阶段接入正式产物读取。",
                ),
                structured={
                    "path": str(target),
                    "name": target.name,
                    "content": content,
                    "artifactType": target.suffix.lstrip(".") or "text",
                },
                metadata={
                    "length": len(content),
                    "truncated": len(content) > DEFAULT_CONTENT_PREVIEW_LIMIT,
                },
            )
        except ToolExecutionError as exc:
            return self.failure(exc.error_code, exc.error_message)
        except FileNotFoundError:
            return self.failure(
                "artifact_not_found",
                "未找到指定产物",
                llm_observation="产物读取失败：未找到指定产物。请检查 artifact path/name，或先查看产生该产物的工具返回。",
            )
        except UnicodeDecodeError:
            return self.failure(
                "unsupported_encoding",
                "当前仅支持 UTF-8 文本产物读取",
                llm_observation="产物读取失败：当前产物不是 UTF-8 文本，暂不能用 artifact_read 直接读取正文。",
            )

    def _resolve_artifact_target(self, raw_path: str | None, artifact_name: str | None) -> Path:
        if raw_path:
            target = self._resolve_existing_path(raw_path)
            if target is not None:
                return target

        artifact_dir = ensure_artifact_dir()
        candidates = sorted(artifact_dir.glob(f"*-{Path(artifact_name or '').name}"), key=lambda item: item.stat().st_mtime, reverse=True)
        if not candidates:
            raise FileNotFoundError(artifact_name)
        return candidates[0]

    def _resolve_existing_path(self, raw_path: str) -> Path | None:
        """兼容 artifact_save 返回的绝对路径、短文件名和 artifact 目录相对路径。"""
        try:
            workspace_target = self.resolve_workspace_path(raw_path)
            if workspace_target.is_file():
                return workspace_target
        except ToolExecutionError:
            workspace_target = None

        artifact_dir = ensure_artifact_dir()
        raw = Path(raw_path)
        artifact_candidates = []
        if not raw.is_absolute():
            artifact_candidates.append((artifact_dir / raw).resolve())
        artifact_candidates.append((artifact_dir / raw.name).resolve())
        for candidate in artifact_candidates:
            try:
                candidate.relative_to(artifact_dir.resolve())
            except ValueError:
                continue
            if candidate.is_file():
                return candidate
        return None
