"""DeepSearch 内部证据层的安全边界测试。

这些测试刻意只调用 ``EvidenceCollectionService`` 的原子能力；多轮研究、最终结论和 artifact
由 ``test_deep_search.py`` 覆盖，不能在证据层重新建立第二套工作流。
"""

import hashlib
import logging

import pytest

from app.deepsearch.prompts import grounding_prompt, source_triage_prompt
from app.research.evidence_collection import EvidenceCollectionService, _fetched_for_model_batch
from app.research.models import CandidateSource, FetchResult, ResearchDimension, ResearchPlan, ResearchRequest, SourceSelection
from app.research.stages import ResearchStageRunner
from app.runtime.errors import ToolExecutionError
from app.tools.search_provider import SearchHit
from app.tools.web_security import FetchedResponse


class StubProvider:
    def __init__(self, hits):
        self.hits = hits

    def search(self, _query: str, limit: int):
        return self.hits[:limit]


class StubFetcher:
    def __init__(self, content_by_url):
        self.content_by_url = content_by_url

    def fetch(self, url: str, _timeout_seconds: float, _max_response_bytes: int):
        return FetchedResponse(url, 200, "text/plain", self.content_by_url[url].encode("utf-8"), 0)


class PrimaryFailingFetcher(StubFetcher):
    """模拟主选 URL 的暂时不可用，验证候补仍走完整的抓取和证据校验链路。"""

    def __init__(self, content_by_url, failing_url: str):
        super().__init__(content_by_url)
        self.failing_url = failing_url

    def fetch(self, url: str, timeout_seconds: float, max_response_bytes: int):
        if url == self.failing_url:
            raise ToolExecutionError("fetch_timeout", "公开正文抓取超时")
        return super().fetch(url, timeout_seconds, max_response_bytes)


class SequencedLlm:
    def __init__(self, outputs):
        self.outputs = list(outputs)

    def complete(self, _request):
        return type("Response", (), {"content": self.outputs.pop(0), "model_alias": "mock", "retry_count": 0})()


def _source_id(url: str) -> str:
    return "src_" + hashlib.sha256(url.encode("utf-8")).hexdigest()[:16]


def _service(url: str, content: str, outputs: list[dict]) -> EvidenceCollectionService:
    return EvidenceCollectionService(
        search_provider=StubProvider([SearchHit("Source", url, "public.example", "summary", "mock", 1)]),
        fetcher=StubFetcher({url: content}),
        stage_runner=ResearchStageRunner(client=SequencedLlm(outputs), max_calls=6),
    )


def _explicit_request() -> ResearchRequest:
    return ResearchRequest(topic="tool observation", queries=["tool observation guide"], maxSearches=1, maxFetches=1)


def _prepared(service: EvidenceCollectionService):
    request = _explicit_request()
    budget = service.build_budget(request)
    brief = service.build_brief(request, budget)
    plan = service.plan_research(request, brief, budget, [], system_prompt="not used for explicit queries")
    sources = service.search_sources(plan.queries, budget, [])
    return budget, brief, plan, sources


def _selection(url: str, source_id: str | None = None) -> dict:
    return {
        "schemaVersion": "SourceSelection.v3",
        "selectedSources": [{
            "sourceId": source_id or _source_id(url), "questionIndexes": [0],
            "coverageRole": "official_guidance",
            "diversityContribution": "official source", "reason": "directly answers the question",
        }],
    }


def _mapping(url: str, quote: str, dimension: str = "definition") -> dict:
    return {
        "schemaVersion": "EvidenceMapping.v2",
        "evidence": [{
            "sourceId": _source_id(url), "questionIndexes": [0], "researchDimension": dimension,
            "claim": "Tool observations retain actionable facts.", "quote": quote,
            "evidenceType": "recommendation", "relation": "supports",
        }],
    }


def test_evidence_layer_discards_unlocatable_quote_and_records_limitation():
    url = "https://public.example/article"
    service = _service(url, "actual fetched content", [_selection(url), _mapping(url, "made up quote")])
    budget, brief, plan, sources = _prepared(service)
    limitations: list[str] = []

    fetched, evidence = service.collect_evidence(
        brief, plan, budget, sources, [], limitations,
        selection_prompt=source_triage_prompt(), grounding_prompt=grounding_prompt(),
    )

    assert len(fetched) == 1
    assert evidence == []
    assert any("无法在抓取正文中定位" in item for item in limitations)


def test_evidence_layer_rejects_source_outside_candidate_set_but_keeps_real_candidates_researchable():
    """虚构 sourceId 必须拒绝，但不能让已搜索到的真实候选一起断链。"""
    url = "https://public.example/article"
    service = _service(url, "verified fallback content", [
        _selection(url, "src_not_a_candidate"),
        _mapping(url, "verified fallback content"),
    ])
    budget, brief, plan, sources = _prepared(service)
    limitations: list[str] = []

    _fetched, evidence = service.collect_evidence(
        brief, plan, budget, sources, [], limitations,
        selection_prompt=source_triage_prompt(), grounding_prompt=grounding_prompt(),
    )

    assert evidence
    assert sources[0].status.value == "fetched"
    assert any("候选集之外" in item for item in limitations)
    assert any("受控后备抓取" in item for item in limitations)


def test_selection_keeps_a_useful_public_source_without_requiring_a_model_source_type_label():
    """选源只决定抓取优先级，不能因模型来源类型标签而让可验证候选断链。"""
    url = "https://public.example/article"
    service = _service(url, "verified public explanation", [_selection(url), _mapping(url, "verified public explanation")])
    budget, brief, plan, sources = _prepared(service)
    limitations: list[str] = []

    _fetched, evidence = service.collect_evidence(
        brief, plan, budget, sources, [], limitations,
        selection_prompt=source_triage_prompt(), grounding_prompt=grounding_prompt(),
    )

    assert evidence


def test_same_domain_complementary_pages_are_not_rejected_when_other_domains_exist():
    """跨域候选存在时，同域的端点/参数页仍可作为互补官方文档共同入选。"""
    first_url = "https://docs.example.com/api/search"
    second_url = "https://docs.example.com/api/parameters"
    other_url = "https://blog.example.net/explanation"
    service = _service(first_url, "unused", [])
    request = ResearchRequest(
        topic="official API research",
        queries=["official API search parameters"],
        maxSearches=1,
        maxFetches=3,
    )
    budget = service.build_budget(request)
    brief = service.build_brief(request, budget)
    plan = service.plan_research(request, brief, budget, [], system_prompt="not used for explicit queries")
    candidates = [
        CandidateSource(sourceId=_source_id(first_url), title="Search endpoint", url=first_url, domain="docs.example.com",
                        snippet="endpoint", provider="mock", rank=1, queryIndexes=[0]),
        CandidateSource(sourceId=_source_id(second_url), title="Search parameters", url=second_url, domain="docs.example.com",
                        snippet="parameters", provider="mock", rank=2, queryIndexes=[0]),
        CandidateSource(sourceId=_source_id(other_url), title="Third-party explanation", url=other_url, domain="blog.example.net",
                        snippet="external", provider="mock", rank=3, queryIndexes=[0]),
    ]
    selection = SourceSelection.model_validate({
        "schemaVersion": "SourceSelection.v3",
        "selectedSources": [
            {
                "sourceId": _source_id(first_url), "questionIndexes": [0], "coverageRole": "official_guidance",
                "diversityContribution": "endpoint facts",
                "reason": "verify the request endpoint",
            },
            {
                "sourceId": _source_id(second_url), "questionIndexes": [0], "coverageRole": "official_guidance",
                "diversityContribution": "parameter semantics",
                "reason": "verify parameter definitions",
            },
        ],
    })

    selected = service._validated_selection(selection, candidates, brief, plan, budget, [])

    assert [source.url for source in selected] == [first_url, second_url]
    assert candidates[2].rejection_reason is None


def test_empty_model_selection_fallback_prefers_cross_domain_then_fills_distinct_same_domain_urls():
    first_url = "https://docs.example.com/api/search"
    second_url = "https://docs.example.com/api/parameters"
    other_url = "https://standards.example.net/search-spec"
    service = _service(first_url, "unused", [])
    candidates = [
        CandidateSource(sourceId=_source_id(first_url), title="Search endpoint", url=first_url, domain="docs.example.com",
                        snippet="endpoint", provider="mock", rank=1, queryIndexes=[0]),
        CandidateSource(sourceId=_source_id(second_url), title="Search parameters", url=second_url, domain="docs.example.com",
                        snippet="parameters", provider="mock", rank=2, queryIndexes=[0]),
        CandidateSource(sourceId=_source_id(other_url), title="Search standard", url=other_url, domain="standards.example.net",
                        snippet="standard", provider="mock", rank=3, queryIndexes=[0]),
    ]

    selected = service._fallback_selection(candidates, remaining_fetches=3, preferred_domains=[])

    assert [source.url for source in selected] == [first_url, other_url, second_url]


def test_source_selection_logs_only_rejection_counts_without_candidate_urls(caplog):
    url = "https://docs.example.com/api/search"
    second_url = "https://docs.example.com/api/parameters"
    service = _service(url, "unused", [])
    request = ResearchRequest(topic="official API research", queries=["official API search"], maxSearches=1, maxFetches=1)
    budget = service.build_budget(request)
    brief = service.build_brief(request, budget)
    plan = service.plan_research(request, brief, budget, [], system_prompt="not used for explicit queries")
    candidates = [
        CandidateSource(sourceId=_source_id(url), title="Search endpoint", url=url, domain="docs.example.com",
                        snippet="endpoint", provider="mock", rank=1, queryIndexes=[0]),
        CandidateSource(sourceId=_source_id(second_url), title="Search parameters", url=second_url, domain="docs.example.com",
                        snippet="parameters", provider="mock", rank=2, queryIndexes=[0]),
    ]
    selection = SourceSelection.model_validate({
        "schemaVersion": "SourceSelection.v3",
        "selectedSources": [
            _selection(url)["selectedSources"][0],
            {**_selection(url)["selectedSources"][0], "sourceId": "src_missing"},
            _selection(url)["selectedSources"][0],
            {**_selection(second_url)["selectedSources"][0], "sourceId": _source_id(second_url)},
        ],
    })

    with caplog.at_level(logging.INFO, logger="app.research.evidence_collection"):
        selected = service._validated_selection(selection, candidates, brief, plan, budget, [])

    assert [source.url for source in selected] == [url]
    message = next(record.getMessage() for record in caplog.records if "source selection validated" in record.getMessage())
    assert "'outside_candidate': 1" in message
    assert "'duplicate': 1" in message
    assert "'budget_exhausted': 1" in message
    assert url not in message
    assert second_url not in message


def test_empty_model_selection_uses_controlled_fallback_then_still_requires_quote_verification():
    url = "https://public.example/article"
    service = _service(url, "verified fallback evidence", [
        {"schemaVersion": "SourceSelection.v3", "selectedSources": []},
        _mapping(url, "verified fallback evidence"),
    ])
    budget, brief, plan, sources = _prepared(service)
    limitations: list[str] = []

    outcome = service.collect_evidence(
        brief, plan, budget, sources, [], limitations,
        selection_prompt=source_triage_prompt(), grounding_prompt=grounding_prompt(),
    )

    assert outcome.used_selection_fallback is True
    assert len(outcome.evidence) == 1
    assert any("受控后备抓取" in item for item in limitations)


def test_plan_compresses_query_set_that_silently_omits_a_research_question():
    """自动 Planner 不能因为 query 预算较小而让后面的研究问题失去检索入口。"""
    url = "https://public.example/article"
    service = _service(url, "unused", [])
    request = ResearchRequest(topic="two questions", questions=["first", "second"], maxSearches=2, maxFetches=1)
    budget = service.build_budget(request)
    brief = service.build_brief(request, budget)
    incomplete_plan = ResearchPlan.model_validate({
        "schemaVersion": "ResearchPlan.v2",
        "questionStrategies": [
            {
                "questionIndex": 0, "informationNeed": "first", "researchDimensions": ["definition"],
                "preferredEvidenceTypes": ["official_documentation"], "freshnessNeed": "unspecified",
            },
            {
                "questionIndex": 1, "informationNeed": "second", "researchDimensions": ["definition"],
                "preferredEvidenceTypes": ["official_documentation"], "freshnessNeed": "unspecified",
            },
        ],
        "queries": [{
            "query": "first question only", "questionIndexes": [0], "researchDimension": "definition",
            "sourceIntent": "official_documentation", "purpose": "covers only the first question",
        }],
    })

    limitations: list[str] = []
    result = service._validated_plan(incomplete_plan, brief, budget, limitations)

    assert {index for query in result.queries for index in query.question_indexes} == {0, 1}
    assert any("自动压缩" in item for item in limitations)


def test_plan_repairs_an_over_budget_question_split_before_returning_control_to_react():
    """计划压缩是 Rich Tool 的内部恢复，不应让外层 Agent 重调同一工具。"""
    url = "https://public.example/article"
    service = _service(url, "unused", [
        {
            "schemaVersion": "ResearchPlan.v2",
            "questionStrategies": [
                {
                    "questionIndex": 0, "informationNeed": "first", "researchDimensions": ["definition"],
                    "preferredEvidenceTypes": ["official_documentation"], "freshnessNeed": "unspecified",
                },
                {
                    "questionIndex": 1, "informationNeed": "second", "researchDimensions": ["definition"],
                    "preferredEvidenceTypes": ["official_documentation"], "freshnessNeed": "unspecified",
                },
            ],
            "queries": [
                {
                    "query": "first question", "questionIndexes": [0], "researchDimension": "definition",
                    "sourceIntent": "official_documentation", "purpose": "first",
                },
                {
                    "query": "second question", "questionIndexes": [1], "researchDimension": "definition",
                    "sourceIntent": "official_documentation", "purpose": "second",
                },
            ],
        },
        {
            "schemaVersion": "ResearchPlan.v2",
            "questionStrategies": [
                {
                    "questionIndex": 0, "informationNeed": "first", "researchDimensions": ["definition"],
                    "preferredEvidenceTypes": ["official_documentation"], "freshnessNeed": "unspecified",
                },
                {
                    "questionIndex": 1, "informationNeed": "second", "researchDimensions": ["definition"],
                    "preferredEvidenceTypes": ["official_documentation"], "freshnessNeed": "unspecified",
                },
            ],
            "queries": [{
                "query": "combined question", "questionIndexes": [0, 1], "researchDimension": "definition",
                "sourceIntent": "official_documentation", "purpose": "shared official terminology",
            }],
        },
    ])
    request = ResearchRequest(topic="repair", questions=["first", "second"], maxSearches=1, maxFetches=1)
    budget = service.build_budget(request)
    brief = service.build_brief(request, budget)
    limitations: list[str] = []

    plan = service.plan_research(
        request, brief, budget, limitations, system_prompt="initial plan", repair_prompt="repair plan",
    )

    assert len(plan.queries) == 1
    assert plan.queries[0].question_indexes == [0, 1]
    assert any("自动压缩" in item for item in limitations)


def test_source_selection_narrows_an_overbroad_question_scope_instead_of_discarding_a_usable_candidate():
    """模型的覆盖判断可过宽，但候选的真实 query 归属仍可作为安全下界。"""
    url = "https://public.example/article"
    service = _service(url, "unused", [])
    request = ResearchRequest(topic="scope", questions=["first", "second"], maxSearches=1, maxFetches=1)
    budget = service.build_budget(request)
    brief = service.build_brief(request, budget)
    plan = ResearchPlan.model_validate({
        "schemaVersion": "ResearchPlan.v2",
        "questionStrategies": [
            {
                "questionIndex": 0, "informationNeed": "first", "researchDimensions": ["definition"],
                "preferredEvidenceTypes": ["official_documentation"], "freshnessNeed": "unspecified",
            },
            {
                "questionIndex": 1, "informationNeed": "second", "researchDimensions": ["definition"],
                "preferredEvidenceTypes": ["official_documentation"], "freshnessNeed": "unspecified",
            },
        ],
        "queries": [{
            "query": "first", "questionIndexes": [0], "researchDimension": "definition",
            "sourceIntent": "official_documentation", "purpose": "first only",
        }],
    })
    candidate = CandidateSource(
        sourceId=_source_id(url), title="Source", url=url, domain="public.example", snippet="summary",
        provider="mock", rank=1, queryIndexes=[0],
    )
    selection = SourceSelection.model_validate({
        "schemaVersion": "SourceSelection.v3",
        "selectedSources": [{
            "sourceId": _source_id(url), "questionIndexes": [0, 1], "coverageRole": "official_guidance",
            "diversityContribution": "source",
            "reason": "model overstates the scope",
        }],
    })
    limitations: list[str] = []

    selected = service._validated_selection(selection, [candidate], brief, plan, budget, limitations)

    assert selected == [candidate]
    assert candidate.query_indexes == [0]
    assert any("按候选的真实问题归属收缩" in item for item in limitations)


def test_preferred_domains_prioritize_but_do_not_reject_a_useful_public_source():
    """没有命中偏好域时，相关公开来源仍应进入抓取和 quote 验证。"""
    url = "https://community.example/practical-guide"
    service = _service(url, "A verifiable implementation detail.", [
        _selection(url), _mapping(url, "A verifiable implementation detail."),
    ])
    request = ResearchRequest(
        topic="implementation practice",
        queries=["implementation practice"],
        preferredDomains=["official.example"],
        maxSearches=1,
        maxFetches=1,
    )
    budget = service.build_budget(request)
    brief = service.build_brief(request, budget)
    plan = service.plan_research(request, brief, budget, [], system_prompt="not used for explicit queries")
    sources = service.search_sources(plan.queries, budget, [])

    _fetched, evidence = service.collect_evidence(
        brief, plan, budget, sources, [], [],
        selection_prompt=source_triage_prompt(), grounding_prompt=grounding_prompt(),
    )

    assert evidence
    assert evidence[0].source_id == _source_id(url)


def test_fallback_uses_public_candidates_when_no_preferred_domain_is_available():
    """preferredDomains 是排序提示，绝不能在没有命中时把 fallback 变为空集。"""
    first_url = "https://community.example/a"
    second_url = "https://blog.example/b"
    service = _service(first_url, "unused", [])
    candidates = [
        CandidateSource(sourceId=_source_id(first_url), title="A", url=first_url, domain="community.example",
                        snippet="first", provider="mock", rank=1, queryIndexes=[0]),
        CandidateSource(sourceId=_source_id(second_url), title="B", url=second_url, domain="blog.example",
                        snippet="second", provider="mock", rank=2, queryIndexes=[0]),
    ]

    selected = service._fallback_selection(candidates, remaining_fetches=2, preferred_domains=["official.example"])

    assert [source.url for source in selected] == [first_url, second_url]


def test_primary_fetch_failure_uses_budgeted_candidate_fallback_before_declaring_zero_evidence():
    """候补来源不是直接证据，必须先成功抓取，再由 Ground 节点给出可定位 quote。"""
    primary_url = "https://first.example/primary"
    fallback_url = "https://second.example/fallback"
    provider = StubProvider([
        SearchHit("Primary", primary_url, "first.example", "primary", "mock", 1),
        SearchHit("Fallback", fallback_url, "second.example", "fallback", "mock", 2),
    ])
    service = EvidenceCollectionService(
        search_provider=provider,
        fetcher=PrimaryFailingFetcher({fallback_url: "Fallback verified evidence."}, primary_url),
        stage_runner=ResearchStageRunner(
            client=SequencedLlm([_selection(primary_url), _mapping(fallback_url, "Fallback verified evidence.")]),
            max_calls=4,
        ),
    )
    request = ResearchRequest(
        topic="fallback", queries=["fallback evidence"], maxSearches=1, maxFetches=2,
    )
    budget = service.build_budget(request)
    brief = service.build_brief(request, budget)
    plan = service.plan_research(request, brief, budget, [], system_prompt="explicit query")
    sources = service.search_sources(plan.queries, budget, [])
    limitations: list[str] = []

    outcome = service.collect_evidence(
        brief, plan, budget, sources, [], limitations,
        selection_prompt=source_triage_prompt(), grounding_prompt=grounding_prompt(),
    )

    assert outcome.used_selection_fallback is True
    assert budget.fetches_attempted == 2
    assert len(outcome.evidence) == 1
    assert outcome.evidence[0].source_id == _source_id(fallback_url)
    assert any("主选来源均未能抓取" in item for item in limitations)
    assert any("无法抓取" in item for item in limitations)


def test_evidence_layer_rejects_dimension_not_allowed_by_plan():
    url = "https://public.example/article"
    service = _service(url, "verified fact", [_selection(url), _mapping(url, "verified fact", "mechanism")])
    budget, brief, plan, sources = _prepared(service)
    plan.question_strategies[0].research_dimensions = [ResearchDimension.DEFINITION]
    limitations: list[str] = []

    _fetched, evidence = service.collect_evidence(
        brief, plan, budget, sources, [], limitations,
        selection_prompt=source_triage_prompt(), grounding_prompt=grounding_prompt(),
    )

    assert evidence == []
    assert any("研究维度" in item for item in limitations)


def test_ground_context_budget_is_shared_across_sources():
    sources = [
        FetchResult(sourceId="src-a", finalUrl="https://a.example", title="A", content="A" * 500, contentType="text/plain", contentHash="a"),
        FetchResult(sourceId="src-b", finalUrl="https://b.example", title="B", content="B" * 500, contentType="text/plain", contentHash="b"),
    ]

    payload = _fetched_for_model_batch(sources, 200)

    assert len(payload) == 2
    assert sum(len(item["content"]) for item in payload) <= 200
    assert all(item["contentTruncated"] for item in payload)


def test_research_plan_schema_accepts_the_service_search_hard_limit():
    """Planner 协议必须允许 standard/deep 的饱和搜索预算，而非在 Schema 层提前截断。"""
    plan = ResearchPlan.model_validate({
        "schemaVersion": "ResearchPlan.v2",
        "questionStrategies": [{
            "questionIndex": 0,
            "informationNeed": "research need",
            "researchDimensions": ["definition"],
            "preferredEvidenceTypes": ["official_documentation"],
            "freshnessNeed": "unspecified",
        }],
        "queries": [{
            "query": f"query {index}",
            "questionIndexes": [0],
            "researchDimension": "definition",
            "sourceIntent": "official_documentation",
            "purpose": "collect complementary evidence",
        } for index in range(12)],
    })

    assert len(plan.queries) == 12
