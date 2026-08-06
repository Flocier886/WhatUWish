import asyncio
import json
import logging
from queue import Queue
from threading import Thread
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse

from app.deepsearch.execution import DeepSearchCancellationToken, DeepSearchEventPublisher, DeepSearchExecutionContext
from app.deepsearch.models import (
    DeepSearchDeliveryDisposition,
    DeepSearchDeliveryMode,
    DeepSearchCallerAction,
    DeepSearchPhase,
    DeepSearchResult,
    DeepSearchStartRequest,
    DeepSearchStatus,
)
from app.runtime.errors import ToolExecutionError
from app.deepsearch.service import create_deep_search_service, failure_caller_action, failure_disposition, research_scope_fingerprint
from app.runtime.models import ToolExecuteRequest, ToolExecuteResponse
from app.runtime.registry import TOOL_REGISTRY

router = APIRouter()
logger = logging.getLogger(__name__)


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


@router.post("/api/v1/rich-tools/deep-search/stream")
async def stream_deep_search(request: Request, payload: DeepSearchStartRequest) -> StreamingResponse:
    """运行独立 DeepSearch，并将节点完成时产生的事件实时编码为 SSE。"""
    queue: Queue[tuple[str, Any] | None] = Queue()
    cancellation = DeepSearchCancellationToken()
    execution = DeepSearchExecutionContext.create(payload.execution_id)
    logger.info(
        "DeepSearch request accepted: researchExecutionId=%s executionId=%s depth=%s",
        execution.research_execution_id,
        execution.echo_execution_id,
        payload.research_depth.value,
    )

    def publish(event) -> None:
        if event.phase == DeepSearchPhase.ARTIFACT_CREATED:
            event_name = "artifact"
        elif event.phase in {DeepSearchPhase.RESEARCH_FAILED, DeepSearchPhase.RESEARCH_CANCELLED}:
            event_name = "error"
        else:
            event_name = "progress"
        queue.put((event_name, event.model_dump(by_alias=True, mode="json")))

    publisher = DeepSearchEventPublisher(execution, sink=publish)

    def run_workflow() -> None:
        try:
            result = create_deep_search_service().run_rich(payload, cancellation=cancellation, publisher=publisher)
            logger.info(
                "DeepSearch workflow completed: researchExecutionId=%s status=%s sources=%s evidence=%s artifacts=%s stopReason=%s",
                execution.research_execution_id,
                result.status.value,
                len(result.sources),
                len(result.evidence),
                len(result.artifacts),
                result.stop_reason,
            )
            queue.put(("result", result.model_dump(by_alias=True, mode="json")))
        except ToolExecutionError as exc:
            logger.warning(
                "DeepSearch workflow failed: researchExecutionId=%s errorCode=%s messageLength=%s",
                execution.research_execution_id,
                exc.error_code,
                len(exc.error_message),
            )
            event = publisher.emit(DeepSearchPhase.RESEARCH_FAILED, DeepSearchStatus.FAILED, exc.error_message, {"errorCode": exc.error_code})
            queue.put(("result", _failure_result(payload, execution, event, exc.error_code, exc.error_message,
                                                   failure_disposition(exc), failure_caller_action(exc)).model_dump(by_alias=True, mode="json")))
        except Exception:
            logger.exception("DeepSearch workflow failed unexpectedly: researchExecutionId=%s", execution.research_execution_id)
            # 防止基础设施异常让 SSE 无终止，同时保持事件版本和顺序字段完整。
            event = publisher.emit(DeepSearchPhase.RESEARCH_FAILED, DeepSearchStatus.FAILED, "DeepSearch 服务出现未预期错误。")
            queue.put(("result", _failure_result(payload, execution, event, "deep_search_internal_error", event.summary,
                                                   DeepSearchDeliveryDisposition.FAILED_UNRECOVERABLE,
                                                   DeepSearchCallerAction.USE_OTHER_CAPABILITY).model_dump(by_alias=True, mode="json")))
        finally:
            queue.put(None)

    worker = Thread(target=run_workflow, name=f"deep-search-{execution.research_execution_id[-8:]}", daemon=True)
    worker.start()

    async def event_stream():
        try:
            while True:
                if await request.is_disconnected():
                    cancellation.cancel("SSE 客户端已断开，已请求停止后续 DeepSearch 操作。")
                    return
                item = await asyncio.to_thread(queue.get)
                if item is None:
                    return
                event_name, body = item
                yield _encode_sse(event_name, body)
        finally:
            cancellation.cancel("SSE 流已关闭，已请求停止后续 DeepSearch 操作。")

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


def _failure_result(
    payload: DeepSearchStartRequest,
    execution: DeepSearchExecutionContext,
    event,
    error_code: str,
    message: str,
    disposition: DeepSearchDeliveryDisposition,
    caller_action: DeepSearchCallerAction,
) -> DeepSearchResult:
    """所有路由级终态出口都必须满足同一 Rich Tool 最终结果契约。"""
    return DeepSearchResult(
        executionId=execution.echo_execution_id,
        researchExecutionId=execution.research_execution_id,
        status=DeepSearchStatus.FAILED,
        deliveryDisposition=disposition,
        callerAction=caller_action,
        researchScopeFingerprint=research_scope_fingerprint(payload),
        deliveryMode=DeepSearchDeliveryMode.INSUFFICIENT_EVIDENCE,
        summary=message,
        presentationSummary=message[:1200],
        stopReason=error_code,
        limitations=[message],
        stageSummaries=[{"sequence": event.sequence, "phase": event.phase.value, "status": event.status.value, "summary": event.summary}],
    )


def _encode_sse(event_name: str, body: dict[str, Any]) -> str:
    """使用单行 JSON data，避免未转义换行破坏 SSE 消费顺序。"""
    return f"event: {event_name}\ndata: {json.dumps(body, ensure_ascii=False, separators=(',', ':'))}\n\n"
