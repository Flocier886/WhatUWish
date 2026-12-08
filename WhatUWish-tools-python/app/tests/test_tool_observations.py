from app.runtime.models import ToolExecuteRequest
from app.tool.web.search_provider import SearchHit
from app.tool.web.web_search import WebSearchTool


def request(tool_name: str, arguments: dict):
    return ToolExecuteRequest(toolName=tool_name, arguments=arguments)


def test_web_search_observation_contains_real_source_summary(monkeypatch):
    class StubSearchProvider:
        def search_first_with_summary(self, query: str, limit: int, allowed, blocked):
            from app.tool.web.search_provider import SearchResult

            assert query == "agent tool observation"
            assert limit == 2
            assert allowed == blocked == ()
            return SearchResult([
                SearchHit(
                    title="真实研究来源",
                    url="https://example.com/research",
                    domain="example.com",
                    snippet="这是经过 Provider 返回并规范化的真实来源摘要。",
                    provider="tavily",
                    rank=1,
                )
            ])

    monkeypatch.setattr("app.tool.web.web_search.create_search_provider", lambda: StubSearchProvider())
    response = WebSearchTool().execute(request("web_search", {"query": "agent tool observation", "limit": 2}))

    assert response.success is True
    assert "真实研究来源" in response.llm_observation
    assert "URL:" in response.llm_observation
    assert "example.com (tavily)" in response.llm_observation
    assert "占位" not in response.llm_observation
    assert response.metadata == {"limit": 2, "resultCount": 1, "provider": "tavily"}
