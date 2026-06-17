from fastapi import APIRouter, HTTPException

from app.runtime.models import ToolExecuteRequest, ToolExecuteResponse
from app.runtime.registry import TOOL_REGISTRY

router = APIRouter()


@router.get("/api/v1/health")
def health() -> dict:
    return {"success": True, "service": "python-tool-service", "status": "UP"}


@router.get("/api/v1/tools")
def list_tools() -> dict:
    return {
        "success": True,
        "tools": [
            {
                "name": tool.name,
                "description": tool.description,
            }
            for tool in TOOL_REGISTRY.list_tools()
        ],
    }


@router.post("/api/v1/tools/execute", response_model=ToolExecuteResponse)
def execute_tool(request: ToolExecuteRequest) -> ToolExecuteResponse:
    tool = TOOL_REGISTRY.get(request.tool_name)
    if tool is None:
        raise HTTPException(status_code=404, detail=f"Tool not found: {request.tool_name}")
    return tool.execute(request)
