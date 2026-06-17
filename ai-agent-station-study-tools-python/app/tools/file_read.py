from app.runtime.context import DEFAULT_CONTENT_PREVIEW_LIMIT
from app.runtime.errors import ToolExecutionError
from app.runtime.models import ToolExecuteRequest, ToolExecuteResponse
from app.tools.base import BasePythonTool


class FileReadTool(BasePythonTool):
    """读取工作区中的文本文件内容。"""

    name = "file_read"
    description = "读取工作区内的本地文本文件内容。"

    def execute(self, request: ToolExecuteRequest) -> ToolExecuteResponse:
        try:
            raw_path = self.require_argument(request.arguments, "path")
            target = self.resolve_workspace_path(raw_path)
            content = target.read_text(encoding="utf-8")
            preview = content[:DEFAULT_CONTENT_PREVIEW_LIMIT]
            return self.success(
                output=f"已读取文件 {target.name}\n{preview}",
                structured={
                    "path": str(target),
                    "name": target.name,
                    "content": content,
                },
                metadata={
                    "length": len(content),
                    "truncated": len(content) > DEFAULT_CONTENT_PREVIEW_LIMIT,
                },
            )
        except ToolExecutionError as exc:
            return self.failure(exc.error_code, exc.error_message)
        except FileNotFoundError:
            return self.failure("file_not_found", "目标文件不存在")
        except UnicodeDecodeError:
            return self.failure("unsupported_encoding", "当前仅支持 UTF-8 文本文件读取")

