"""KI-SEC-002：Python 工具服务来源边界策略纵深防御。"""

import asyncio

import httpx
import pytest

from app.main import app
from app.runtime.models import ToolContext, ToolExecuteRequest
from app.tool.web.search_provider import SearchHit, SearchResult
from app.tool.web.web_fetch import WebFetchTool
from app.tool.web.web_search import WebSearchTool

BLOCKED_TOOLS = [
    "web_search", "web_fetch", "deep_search_tool", "bash", "code_execution",
    "code_interpreter", "host_cli", "browser", "agent_browser",
]


def _policy_context(include_names: bool = True) -> ToolContext:
    return ToolContext(
        sessionId="session-policy",
        runId="run-policy",
        requestId="request-policy",
        toolCallId="call-policy",
        externalSourcePolicy="blocked_for_local_file",
        blockedToolNames=BLOCKED_TOOLS if include_names else None,
    )


def _post_execute(payload: dict) -> httpx.Response:
    async def invoke():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                     base_url="http://test") as client:
            return await client.post("/api/v1/tools/execute", json=payload)

    return asyncio.run(invoke())


def test_web_search_direct_tool_blocks_before_provider_call(monkeypatch):
    called = []

    def provider_should_not_be_created():
        called.append("provider")
        raise AssertionError("策略置位时不得创建搜索 Provider")

    monkeypatch.setattr("app.tool.web.web_search.create_search_provider", provider_should_not_be_created)
    response = WebSearchTool().execute(ToolExecuteRequest(
        toolName="web_search",
        arguments={"query": "ai-agent-station-study github pom.xml"},
        context=_policy_context(),
    ))

    assert called == []
    assert response.success is False
    assert response.status == "failed"
    assert response.error_code == "external_substitution_blocked"
    assert response.error_message == "来源边界策略已阻止该工具调用。"
    assert response.llm_observation.startswith("tool_ok=false")
    assert "来源边界策略已阻止" in response.llm_observation
    assert "上传" in response.llm_observation
    assert response.structured["policyBlocked"] is True
    assert response.structured["errorCode"] == "external_substitution_blocked"
    assert response.metadata == {"policyBlocked": True}


def test_web_fetch_direct_tool_blocks_before_fetch_or_file_write(monkeypatch):
    called = []

    class FailingFetcher:
        def __init__(self, *args, **kwargs):
            called.append("fetcher")
            raise AssertionError("策略置位时不得创建抓取器")

    monkeypatch.setattr("app.tool.web.web_fetch.SafeWebFetcher", FailingFetcher)
    response = WebFetchTool().execute(ToolExecuteRequest(
        toolName="web_fetch",
        arguments={"url": "https://example.com/pom.xml"},
        context=_policy_context(),
    ))

    assert called == []
    assert response.success is False
    assert response.status == "failed"
    assert response.error_code == "external_substitution_blocked"
    assert response.llm_observation.startswith("tool_ok=false")
    assert response.structured["policyBlocked"] is True


def test_route_blocks_policy_tools_without_invoking_provider(monkeypatch):
    called = []

    def provider_should_not_be_created():
        called.append("provider")
        raise AssertionError("路由层应在执行前阻断")

    monkeypatch.setattr("app.tool.web.web_search.create_search_provider", provider_should_not_be_created)
    response = _post_execute({
        "toolName": "web_search",
        "arguments": {"query": "ai-agent-station-study github pom.xml"},
        "context": {
            "sessionId": "session-policy",
            "runId": "run-policy",
            "requestId": "request-policy",
            "toolCallId": "call-policy",
            "externalSourcePolicy": "blocked_for_local_file",
            "blockedToolNames": BLOCKED_TOOLS,
        },
    })

    assert response.status_code == 200
    body = response.json()
    assert called == []
    assert body["success"] is False
    assert body["status"] == "failed"
    assert body["errorCode"] == "external_substitution_blocked"
    assert body["llmObservation"].startswith("tool_ok=false")
    assert "上传" in body["llmObservation"]
    assert body["structured"]["policyBlocked"] is True
    assert body["metadata"]["policyBlocked"] is True


def test_route_blocks_web_fetch_without_invoking_fetcher(monkeypatch):
    called = []

    class FailingFetcher:
        def __init__(self, *args, **kwargs):
            called.append("fetcher")
            raise AssertionError("路由层应在执行前阻断")

    monkeypatch.setattr("app.tool.web.web_fetch.SafeWebFetcher", FailingFetcher)
    response = _post_execute({
        "toolName": "web_fetch",
        "arguments": {"url": "https://example.com/pom.xml"},
        "context": {"externalSourcePolicy": "blocked_for_local_file"},
    })

    assert response.status_code == 200
    body = response.json()
    assert called == []
    assert body["success"] is False
    assert body["errorCode"] == "external_substitution_blocked"
    assert body["structured"]["policyBlocked"] is True


def test_route_without_policy_fields_keeps_existing_web_search_behavior(monkeypatch):
    class Provider:
        def search_first_with_summary(self, query, limit, allowed, blocked):
            hit = SearchHit("Spring Docs", "https://spring.io/docs", "spring.io", "Spring documentation", "stub", 1)
            return SearchResult([hit])

    monkeypatch.setattr("app.tool.web.web_search.create_search_provider", lambda: Provider())
    response = _post_execute({
        "toolName": "web_search",
        "arguments": {"query": "spring boot docs"},
        "context": {"sessionId": "session-public", "runId": "run-public"},
    })

    assert response.status_code == 200
    body = response.json()
    assert body["success"] is True
    assert body["status"] == "success"
    assert "https://spring.io/docs" in body["llmObservation"]
    assert body.get("errorCode") is None


@pytest.mark.parametrize("policy", [None, "", "normal", "disabled"])
def test_non_blocking_policy_values_do_not_change_behavior(policy):
    request = ToolExecuteRequest(
        toolName="web_search",
        arguments={"query": "spring"},
        context=ToolContext(externalSourcePolicy=policy),
    )
    from app.tool.source_boundary import is_tool_blocked

    assert is_tool_blocked(request) is False
