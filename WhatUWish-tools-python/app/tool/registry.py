from app.tool.artifact.artifact_save import ArtifactSaveTool
from app.tool.artifact.artifact_read import ArtifactReadTool
from app.tool.base import BasePythonTool
from app.tool.web.web_fetch import WebFetchTool
from app.tool.web.web_search import WebSearchTool


class ToolRegistry:
    def __init__(self) -> None:
        self._tools: dict[str, BasePythonTool] = {}

    def register(self, tool: BasePythonTool) -> None:
        self._tools[tool.name] = tool

    def get(self, tool_name: str) -> BasePythonTool | None:
        return self._tools.get(tool_name)

    def list_tools(self) -> list[BasePythonTool]:
        return list(self._tools.values())


TOOL_REGISTRY = ToolRegistry()
TOOL_REGISTRY.register(WebSearchTool())
TOOL_REGISTRY.register(WebFetchTool())
TOOL_REGISTRY.register(ArtifactSaveTool())
TOOL_REGISTRY.register(ArtifactReadTool())
