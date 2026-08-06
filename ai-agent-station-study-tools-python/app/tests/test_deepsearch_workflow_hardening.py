"""DeepSearch 工作流加固的回归测试。

这些测试不调用真实搜索、Reader 或研究模型；它们锁定的是预算、并发、回退和对外事实语义，
真实模型质量仍需按文档配置外部服务后单独验收。
"""

from __future__ import annotations

from threading import Barrier

import httpx

from app.deepsearch.models import DeepSearchPhase
from app.deepsearch.models import ResearchDepth
from app.deepsearch.service import _depth_budget_defaults, failure_caller_action
from app.deepsearch.models import DeepSearchCallerAction
from app.research.evidence_collection import EvidenceCollectionService
from app.research.models import PlannedQuery, ResearchRequest
from app.research.stages import ResearchStageRunner
from app.runtime.errors import ToolExecutionError
from app.tools.content_fetcher import ContentFetchSettings, ResearchContentFetcher
from app.tools.search_provider import SearchHit, SearchProviderSet
from app.tools.web_security import FetchedResponse


class _NoopLlm:
    def complete(self, _request):
        raise AssertionError("本测试不应调用研究 LLM")


class _BarrierProvider:
    """两个查询必须同时进入 search 才能继续，验证查询层不是串行循环。"""

    def __init__(self) -> None:
        self.barrier = Barrier(2, timeout=2)

    def search(self, query: str, _limit: int):
        self.barrier.wait()
        return [SearchHit(query, f"https://{query}.example/article", f"{query}.example", "snippet", "mock", 1)]


class _StaticProvider:
    def __init__(self, hits: list[SearchHit] | None = None, error: Exception | None = None) -> None:
        self._hits = hits or []
        self._error = error

    def search(self, _query: str, _limit: int):
        if self._error:
            raise self._error
        return self._hits


class _QuerySpecificFailureProvider:
    """为不同 query 产生不同失败码，用于验证并发诊断不会串线。"""

    def search(self, query: str, _limit: int):
        raise ToolExecutionError(f"{query}_provider_failed", f"{query} provider unavailable")


class _DirectFetcher:
    def __init__(self) -> None:
        self.calls: list[str] = []

    def fetch(self, url: str, _timeout: float, _max_bytes: int) -> FetchedResponse:
        self.calls.append(url)
        return FetchedResponse(url, 200, "text/plain", b"direct fallback content", 0)


def _evidence_service(provider, *, search_concurrency: int = 2) -> EvidenceCollectionService:
    return EvidenceCollectionService(
        search_provider=provider,
        fetcher=_DirectFetcher(),
        stage_runner=ResearchStageRunner(client=_NoopLlm(), max_calls=1),
        max_searches=12,
        max_results_per_search=12,
        max_fetches=10,
        search_concurrency=search_concurrency,
    )


def test_internal_evidence_budget_is_clamped_by_the_mode_default_and_service_guardrail():
    service = _evidence_service(_StaticProvider())

    expanded = service.build_budget(
        ResearchRequest(
            topic="budget boundary",
            maxSearches=12,
            maxResultsPerSearch=12,
            maxFetches=10,
        ),
        defaults=(3, 5, 3),
    )
    tightened = service.build_budget(
        ResearchRequest(topic="budget boundary", maxSearches=1, maxFetches=1),
        defaults=(3, 5, 3),
    )

    assert (expanded.max_searches, expanded.max_results_per_search, expanded.max_fetches) == (3, 5, 3)
    assert (tightened.max_searches, tightened.max_results_per_search, tightened.max_fetches) == (1, 5, 1)


def test_quick_depth_keeps_a_stable_product_budget_and_planner_is_responsible_for_merging_questions():
    """quick 缩短的是迭代与总预算，而不是随问题数隐式扩大；后续由计划合并保留入口。"""
    assert _depth_budget_defaults(ResearchDepth.QUICK) == (3, 5, 3)


def test_planned_queries_fan_out_concurrently_and_keep_stable_source_order():
    service = _evidence_service(_BarrierProvider())
    request = ResearchRequest(topic="parallel")
    budget = service.build_budget(request, defaults=(2, 3, 1))
    queries = [
        PlannedQuery(query="one", questionIndexes=[0], researchDimension="definition", sourceIntent="official_documentation", purpose="one"),
        PlannedQuery(query="two", questionIndexes=[0], researchDimension="definition", sourceIntent="official_documentation", purpose="two"),
    ]

    sources = service.search_sources(queries, budget, [])

    assert [source.url for source in sources] == ["https://one.example/article", "https://two.example/article"]
    assert budget.searches_executed == 2


def test_provider_set_deduplicates_stably_and_isolates_a_failed_provider():
    same = SearchHit("First", "https://example.com/article#fragment", "example.com", "short", "first", 1)
    extra = SearchHit("Second", "https://second.example/article", "second.example", "longer snippet", "second", 1)
    providers = SearchProviderSet([
        _StaticProvider([same]),
        _StaticProvider(error=RuntimeError("network")),
        _StaticProvider([SearchHit("Duplicate", "https://example.com/article", "example.com", "other", "third", 1), extra]),
    ])

    hits = providers.search("research", 5)

    assert [hit.url for hit in hits] == ["https://example.com/article", "https://second.example/article"]
    assert hits[0].provider_names == ("first", "third")
    assert providers.last_failures == ["provider[1]=unexpected_failure"]


def test_concurrent_queries_keep_provider_failures_attached_to_their_originating_query():
    """ProviderSet 的失败摘要必须在线程内回收，不能被另一条并发 query 覆盖。"""
    service = _evidence_service(SearchProviderSet([
        _BarrierProvider(),
        _QuerySpecificFailureProvider(),
    ]))
    request = ResearchRequest(topic="parallel diagnostics")
    budget = service.build_budget(request, defaults=(2, 3, 1))
    queries = [
        PlannedQuery(query="one", questionIndexes=[0], researchDimension="definition", sourceIntent="official_documentation", purpose="one"),
        PlannedQuery(query="two", questionIndexes=[0], researchDimension="definition", sourceIntent="official_documentation", purpose="two"),
    ]
    limitations: list[str] = []

    sources = service.search_sources(queries, budget, limitations)

    assert [source.url for source in sources] == ["https://one.example/article", "https://two.example/article"]
    assert any("查询“one”的部分搜索上游不可用：provider[1]=one_provider_failed" in item for item in limitations)
    assert any("查询“two”的部分搜索上游不可用：provider[1]=two_provider_failed" in item for item in limitations)


def test_reader_failure_falls_back_to_the_existing_safe_fetcher(monkeypatch):
    direct = _DirectFetcher()
    fetcher = ResearchContentFetcher(
        ContentFetchSettings(strategy="jina_reader", reader_min_content_chars=100),
        safe_fetcher=direct,
        transport=httpx.MockTransport(lambda _request: httpx.Response(503)),
    )
    monkeypatch.setattr("app.tools.content_fetcher.validate_public_http_url", lambda url: url)

    result = fetcher.fetch("https://public.example/guide", 5, 2048)

    assert result.content == b"direct fallback content"
    assert direct.calls == ["https://public.example/guide"]
    assert fetcher.last_reader_fallback is True


def test_reader_success_returns_clean_text_without_using_direct_fetcher(monkeypatch):
    direct = _DirectFetcher()
    text = "# Reader result\n\n" + "verified content " * 30
    fetcher = ResearchContentFetcher(
        ContentFetchSettings(strategy="jina_reader", reader_min_content_chars=100),
        safe_fetcher=direct,
        transport=httpx.MockTransport(lambda _request: httpx.Response(200, text=text)),
    )
    monkeypatch.setattr("app.tools.content_fetcher.validate_public_http_url", lambda url: url)

    result = fetcher.fetch("https://public.example/guide", 5, 4096)

    assert result.content == text.encode("utf-8")
    assert direct.calls == []
    assert fetcher.last_reader_fallback is False


def test_new_phase_names_are_append_only_facts():
    # 该断言防止未来把 Live 的“搜索中”覆写成“搜索完成”而丢失历史阶段。
    values = {phase.value for phase in DeepSearchPhase}
    assert {"search_started", "search_completed", "source_selection_completed", "fetch_started", "fetch_completed", "evidence_verified"}.issubset(values)


def test_provider_failures_produce_specific_caller_actions() -> None:
    assert failure_caller_action(ToolExecutionError("search_provider_auth_failed", "auth")) == DeepSearchCallerAction.REFRESH_OR_REPLACE_CREDENTIALS
    assert failure_caller_action(ToolExecutionError("search_provider_rate_limited", "quota")) == DeepSearchCallerAction.WAIT_FOR_PROVIDER_QUOTA
    assert failure_caller_action(ToolExecutionError("search_provider_timeout", "timeout")) == DeepSearchCallerAction.RETRY_LATER
