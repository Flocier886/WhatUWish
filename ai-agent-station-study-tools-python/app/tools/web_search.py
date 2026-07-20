from urllib.parse import quote_plus

from app.runtime.errors import ToolExecutionError
from app.runtime.models import ToolExecuteRequest, ToolExecuteResponse
from app.tools.base import BasePythonTool
from app.tools.observation import web_results_observation


class WebSearchTool(BasePythonTool):
    """当前阶段的占位搜索工具。"""

    name = "web_search"
    description = "返回网页搜索候选链接，当前阶段先提供可联调的占位实现。"

    def execute(self, request: ToolExecuteRequest) -> ToolExecuteResponse:
        try:
            query = self.require_argument(request.arguments, "query")
            limit = self.optional_int_argument(request.arguments, "limit", default=5, min_value=1, max_value=10)
            results = []
            for index in range(limit):
                results.append(
                    {
                        "title": f"Search Result {index + 1} for {query}",
                        "url": f"https://www.google.com/search?q={quote_plus(query)}&n={index + 1}",
                        "snippet": f"这是搜索结果占位项 {index + 1}，后续可替换为真实搜索接入。",
                    }
                )

            output = "\n".join(f"- {item['title']}: {item['url']}" for item in results)
            return self.success(
                output=output,
                llm_observation=web_results_observation(query, results),
                structured={"query": query, "results": results},
                metadata={"placeholder": True, "limit": limit},
            )
        except ToolExecutionError as exc:
            return self.failure(exc.error_code, exc.error_message)
