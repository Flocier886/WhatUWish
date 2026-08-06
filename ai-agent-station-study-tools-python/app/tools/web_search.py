from app.runtime.errors import ToolExecutionError
from app.runtime.models import ToolExecuteRequest, ToolExecuteResponse
from app.tools.base import BasePythonTool
from app.tools.observation import web_results_observation
from app.tools.search_provider import create_search_provider


class WebSearchTool(BasePythonTool):
    """通过受配置控制的真实 Provider 返回网页候选来源。"""

    name = "web_search"
    description = "通过真实搜索 Provider 返回网页候选来源。"

    def execute(self, request: ToolExecuteRequest) -> ToolExecuteResponse:
        try:
            query = self.require_argument(request.arguments, "query")
            limit = self.optional_int_argument(request.arguments, "limit", default=5, min_value=1, max_value=10)
            results = [hit.to_dict() for hit in create_search_provider().search(query, limit)]
            output = "\n".join(f"- {item['title']} ({item['domain']}): {item['url']}" for item in results)
            return self.success(
                output=output or f"网页搜索完成，但没有找到与“{query}”匹配的公开来源。",
                llm_observation=web_results_observation(query, results),
                structured={"query": query, "results": results},
                metadata={"limit": limit, "resultCount": len(results)},
            )
        except ToolExecutionError as exc:
            return self.failure(exc.error_code, exc.error_message)
