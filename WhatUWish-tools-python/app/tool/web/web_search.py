from typing import Any

from app.runtime.errors import ToolExecutionError
from app.runtime.context import clip_text
from app.runtime.models import ToolExecuteRequest, ToolExecuteResponse
from app.tool.base import BasePythonTool
from app.tool.source_boundary import blocked_response, is_tool_blocked
from app.tool.web.search_provider import create_search_provider, parse_domain_filters


def web_results_observation(query: str, results: list[dict[str, Any]]) -> str:
    """为真实搜索结果生成有预算的来源摘要。"""
    lines = [f"网页搜索查询：{query}", f"返回 {len(results)} 条候选结果：", ""]
    for index, item in enumerate(results, start=1):
        lines.append(f"{index}. {item.get('title')}")
        lines.append(f"   来源: {item.get('domain')} ({item.get('provider')})")
        lines.append(f"   URL: {item.get('url')}")
        lines.append(f"   摘要: {clip_text(str(item.get('snippet', '')), 180)}")
    lines.append("\n后续建议：优先用 web_fetch 阅读最相关、最可信的公开来源正文。")
    return clip_text("\n".join(lines), 2800)


class WebSearchTool(BasePythonTool):
    """通过受配置控制的真实 Provider 返回网页候选来源。"""

    name = "web_search"
    description = "通过真实搜索 Provider 返回网页候选来源。"

    def execute(self, request: ToolExecuteRequest) -> ToolExecuteResponse:
        if is_tool_blocked(request):
            return blocked_response(request.tool_name)
        try:
            query = self.require_argument(request.arguments, "query")
            limit = self.optional_int_argument(request.arguments, "limit", default=5, min_value=1, max_value=10)
            allowed, blocked = parse_domain_filters(request.arguments.get("allowed_domains"), request.arguments.get("blocked_domains"))
            provider = create_search_provider()
            search = provider.search_first_with_summary(query, limit, allowed, blocked)
            results = [hit.to_dict() for hit in search.hits]
            summary = clip_text(search.summary, 2000) if search.summary else None
            output = "\n".join(f"- {item['title']} ({item['domain']}): {item['url']}" for item in results)
            if summary:
                output = ("搜索摘要" + ("（无引用来源）" if not results else "") + f"：{summary}\n" + output).strip()
            observation = web_results_observation(query, results)
            if summary:
                observation += "\n搜索摘要" + ("（无引用来源，需进一步核查）" if not results else "") + f"：{summary}"
            return self.success(
                output=output or f"网页搜索完成，但没有找到与“{query}”匹配的公开来源。",
                llm_observation=observation,
                structured={"query": query, "results": results, **({"summary": summary} if summary else {})},
                metadata={"limit": limit, "resultCount": len(results),
                          "provider": search.provider or (results[0]["provider"] if results else None)},
            )
        except ToolExecutionError as exc:
            failures = exc.diagnostics.get("providerFailures", [])
            detail = "；上游状态：" + ", ".join(failures) if failures else ""
            return self.failure(exc.error_code, exc.error_message,
                                llm_observation=exc.error_message + detail)
