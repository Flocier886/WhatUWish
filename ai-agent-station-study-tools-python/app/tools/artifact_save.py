from pathlib import Path
from uuid import uuid4

from app.runtime.context import clip_text, ensure_artifact_dir
from app.runtime.errors import ToolExecutionError
from app.runtime.models import ToolExecuteRequest, ToolExecuteResponse
from app.tools.base import BasePythonTool


class ArtifactSaveTool(BasePythonTool):
    """将文本结果保存为可复用产物。"""

    name = "artifact_save"
    description = "将文本内容保存为统一产物，并返回可追踪的产物引用。"

    def execute(self, request: ToolExecuteRequest) -> ToolExecuteResponse:
        try:
            artifact_name = self.require_argument(request.arguments, "name")
            content = self.require_argument(request.arguments, "content")
            artifact_type = str(request.arguments.get("artifactType", "text")).strip() or "text"

            artifact_dir = ensure_artifact_dir()
            filename = f"{uuid4()}-{Path(artifact_name).name}"
            target = artifact_dir / filename
            target.write_text(content, encoding="utf-8")

            artifact = self.artifact(
                name=artifact_name,
                artifact_type=artifact_type,
                storage_type="file",
                storage_ref=str(target),
                content_summary=clip_text(content, 200),
            )
            return self.success(
                output=f"已保存产物 {artifact_name} 到 {target.name}",
                llm_observation=(
                    f"已保存产物：{artifact_name}\n"
                    f"artifactPath: {target}\n"
                    f"artifactFileName: {target.name}\n"
                    f"artifactType: {artifact_type}\n"
                    "后续读取建议：调用 artifact_read 时可传 name="
                    f"{artifact_name}，或传 path={target}。"
                ),
                structured={
                    "path": str(target),
                    "name": artifact_name,
                    "fileName": target.name,
                    "storageRef": str(target),
                    "artifactType": artifact_type,
                },
                artifacts=[artifact],
                metadata={"size": len(content)},
            )
        except ToolExecutionError as exc:
            return self.failure(exc.error_code, exc.error_message)

