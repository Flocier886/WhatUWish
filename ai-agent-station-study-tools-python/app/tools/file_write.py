from app.runtime.errors import ToolExecutionError
from app.runtime.models import ToolExecuteRequest, ToolExecuteResponse
from app.tools.base import BasePythonTool


class FileWriteTool(BasePythonTool):
    """向工作区中的文件写入文本内容。"""

    name = "file_write"
    description = "在工作区内写入本地文本文件。"

    def execute(self, request: ToolExecuteRequest) -> ToolExecuteResponse:
        try:
            raw_path = self.require_argument(request.arguments, "path")
            content = self.require_argument(request.arguments, "content")
            mode = str(request.arguments.get("mode", "overwrite")).strip().lower()
            if mode not in {"overwrite", "append"}:
                raise ToolExecutionError("invalid_argument", "mode 仅支持 overwrite 或 append")

            target = self.resolve_workspace_path(raw_path)
            target.parent.mkdir(parents=True, exist_ok=True)
            if mode == "append":
                with target.open("a", encoding="utf-8") as handle:
                    handle.write(content)
            else:
                target.write_text(content, encoding="utf-8")

            return self.success(
                output=f"已写入文件 {target.name}，模式={mode}",
                structured={
                    "path": str(target),
                    "name": target.name,
                    "mode": mode,
                },
                metadata={"length": len(content)},
            )
        except ToolExecutionError as exc:
            return self.failure(exc.error_code, exc.error_message)

