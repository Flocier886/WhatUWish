from app.runtime import context as runtime_context
from app.runtime.artifact import persist_text
from app.runtime.artifact_alias import artifact_alias
from app.runtime.models import ToolContext, ToolExecuteRequest
from app.tool.artifact.artifact_read import ArtifactReadTool
from app.tool.web.search_provider import SearchHit
from app.tool.web.web_search import WebSearchTool


def request(tool_name: str, arguments: dict):
    return ToolExecuteRequest(toolName=tool_name, arguments=arguments)


def test_artifact_read_observation_contains_artifact_preview(tmp_path, monkeypatch):
    monkeypatch.setattr(runtime_context, "WORKSPACE_ROOT", tmp_path)
    monkeypatch.setattr(runtime_context, "DEFAULT_ARTIFACT_DIR", tmp_path / "artifacts")
    monkeypatch.setenv("AI_AGENT_ARTIFACT_STORAGE_DIR", str(tmp_path / "artifact-storage"))
    stored = persist_text("产物正文：observation 需要可读预览", "summary.md",
                          ToolContext(sessionId="session-a", runId="run-a", requestId="request-a"))
    response = ArtifactReadTool().execute(request("artifact_read", {
        "artifactId": stored.artifact_id,
        "storageType": stored.storage_type,
        "storageKey": stored.storage_key,
    }))

    assert response.success is True
    assert "产物正文" in response.llm_observation
    assert "已读取 artifact" in response.llm_observation
    assert f"产物别名：{artifact_alias(stored.artifact_id)}" in response.llm_observation
    assert stored.artifact_id not in response.llm_observation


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
