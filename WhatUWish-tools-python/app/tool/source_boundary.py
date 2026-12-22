"""KI-SEC-002 来源边界策略的 Python 纵深防御。

Java 运行时在策略置位时通过非敏感 toolContext 字段携带策略状态；
Python 入口据此在真正发起网络请求/写文件前返回受控失败，不把环境不可用
伪装成策略拦截，也不影响未携带策略字段的既有调用。
"""

from __future__ import annotations

import re
from contextlib import contextmanager
from contextvars import ContextVar
from typing import Any, Iterator, Mapping

from app.runtime.models import ToolContext, ToolExecuteRequest, ToolExecuteResponse
from app.tool.base import failure_observation

EXTERNAL_SUBSTITUTION_BLOCKED_CODE = "external_substitution_blocked"
BLOCKED_FOR_LOCAL_FILE = "blocked_for_local_file"

# D-092 默认阻断集合；rag_retrieval_tool / session_search / 动态 MCP 暂不在此列。
DEFAULT_BLOCKED_TOOL_NAMES = frozenset({
    "web_search",
    "web_fetch",
    "deep_search_tool",
    "bash",
    "code_execution",
    "code_interpreter",
    "host_cli",
    "browser",
    "agent_browser",
})

# 参数级外部抓取工具：只在本次调用确实会抓取远程 URL 时阻断，正常本地文档生成不受影响。
CONDITIONAL_EXTERNAL_FETCH_TOOL_NAMES = frozenset({
    "template_filler",
    "document_generate",
    "slides_generate",
})

_MARKDOWN_IMAGE_HTTP_URL = re.compile(r"!\[[^\]]*\]\(\s*<?https?://", re.IGNORECASE)
_HTML_IMAGE_HTTP_URL = re.compile(r"<img\b[^>]*\bsrc\s*=\s*['\"]?\s*https?://", re.IGNORECASE)

_BLOCKED_ERROR_MESSAGE = "来源边界策略已阻止该工具调用。"
_BLOCKED_GUIDANCE = (
    "不得用公开仓库或网页内容替代无法读取的本地文件；请上传或粘贴文件到工作区，或读取已上传文件。"
)

# 仅在当前材料/文档执行期间传播策略状态，供内部抓取入口（模板 URL、文档远程图片）做纵深拦截。
_ACTIVE_POLICY: ContextVar[bool] = ContextVar("source_boundary_active", default=False)


class SourceBoundaryBlockedError(RuntimeError):
    """内部抓取入口命中来源边界策略时抛出；由材料服务映射为受控失败响应。"""

    def __init__(self, operation: str = "external_fetch") -> None:
        super().__init__(_BLOCKED_ERROR_MESSAGE)
        self.operation = operation


def is_policy_active(context: ToolContext | None) -> bool:
    return context is not None and context.external_source_policy == BLOCKED_FOR_LOCAL_FILE


def blocked_tool_names(context: ToolContext | None) -> frozenset[str]:
    if not is_policy_active(context):
        return frozenset()
    names = set(DEFAULT_BLOCKED_TOOL_NAMES)
    if context is not None and context.blocked_tool_names:
        names.update(name for name in context.blocked_tool_names if isinstance(name, str) and name.strip())
    return frozenset(names)


@contextmanager
def policy_scope(context: ToolContext | None) -> Iterator[None]:
    """把当前请求是否处于策略激活态传播给内部同步/异步抓取入口。"""
    token = _ACTIVE_POLICY.set(is_policy_active(context))
    try:
        yield
    finally:
        _ACTIVE_POLICY.reset(token)


def ensure_external_fetch_allowed(operation: str = "external_fetch") -> None:
    """Python 内部抓取入口的统一纵深检查；未处于策略作用域时不改变原行为。"""
    if _ACTIVE_POLICY.get():
        raise SourceBoundaryBlockedError(operation)


def _is_http_url(value: Any) -> bool:
    return isinstance(value, str) and value.strip().lower().startswith(("http://", "https://"))


def _contains_remote_image_markup(text: str) -> bool:
    return bool(_MARKDOWN_IMAGE_HTTP_URL.search(text) or _HTML_IMAGE_HTTP_URL.search(text))


def _has_nested_http_url(value: Any) -> bool:
    if isinstance(value, Mapping):
        if _is_http_url(value.get("url")):
            return True
        return any(_has_nested_http_url(item) for item in value.values())
    if isinstance(value, (list, tuple)):
        return any(_has_nested_http_url(item) for item in value)
    return False


def _contains_remote_slide_image(arguments: Mapping[str, Any]) -> bool:
    def background_fetches(background: Any) -> bool:
        return isinstance(background, Mapping) and _is_http_url(background.get("image_url", background.get("imageUrl")))

    def image_fetches(image: Any) -> bool:
        return isinstance(image, Mapping) and _is_http_url(image.get("url"))

    if background_fetches(arguments.get("background")):
        return True
    slides = arguments.get("slides")
    if not isinstance(slides, (list, tuple)):
        return False
    for slide in slides:
        if not isinstance(slide, Mapping):
            continue
        if background_fetches(slide.get("background")) or image_fetches(slide.get("image")):
            return True
        columns = slide.get("columns")
        if isinstance(columns, (list, tuple)):
            for column in columns:
                if isinstance(column, Mapping) and image_fetches(column.get("image")):
                    return True
    return False


def is_conditional_external_fetch(tool_name: str | None, arguments: Mapping[str, Any] | None) -> bool:
    """与 Java SourceBoundaryPolicy.isConditionalExternalFetch 保持同一参数口径。"""
    if not tool_name or not isinstance(arguments, Mapping) or not arguments:
        return False
    if tool_name == "template_filler":
        source = str(arguments.get("template_source") or "").strip().lower()
        if source == "url":
            return True
        return _is_http_url(arguments.get("template_url"))
    if tool_name == "document_generate":
        content = arguments.get("content")
        if isinstance(content, str) and _contains_remote_image_markup(content):
            return True
        return _has_nested_http_url(arguments.get("blocks"))
    if tool_name == "slides_generate":
        return _contains_remote_slide_image(arguments)
    return False


def is_request_blocked(tool_name: str, arguments: Mapping[str, Any] | None,
                       context: ToolContext | None) -> bool:
    if not is_policy_active(context):
        return False
    if tool_name in blocked_tool_names(context):
        return True
    return is_conditional_external_fetch(tool_name, arguments)


def is_tool_blocked(request: ToolExecuteRequest) -> bool:
    return is_request_blocked(request.tool_name, request.arguments, request.context)


def blocked_response(tool_name: str) -> ToolExecuteResponse:
    observation = failure_observation(
        EXTERNAL_SUBSTITUTION_BLOCKED_CODE,
        _BLOCKED_ERROR_MESSAGE,
        _BLOCKED_GUIDANCE,
    )
    return ToolExecuteResponse(
        success=False,
        status="failed",
        output=_BLOCKED_ERROR_MESSAGE,
        llmObservation=observation,
        structured={
            "toolName": tool_name,
            "errorCode": EXTERNAL_SUBSTITUTION_BLOCKED_CODE,
            "errorMessage": _BLOCKED_ERROR_MESSAGE,
            "policyBlocked": True,
            "retryable": False,
        },
        ledgerFacts=[],
        artifacts=[],
        errorCode=EXTERNAL_SUBSTITUTION_BLOCKED_CODE,
        errorMessage=_BLOCKED_ERROR_MESSAGE,
        metadata={"policyBlocked": True},
    )
