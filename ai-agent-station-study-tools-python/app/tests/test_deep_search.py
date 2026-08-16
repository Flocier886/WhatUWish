"""DeepSearch 的多轮研究、证据边界和交付回归。"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

from app.deepsearch.execution import DeepSearchCancellationToken, DeepSearchEventPublisher, DeepSearchExecutionContext
from app.deepsearch.models import DeepSearchCitation, DeepSearchPhase, DeepSearchStartRequest, DeepSearchStatus, ResearchDepth
from app.deepsearch.service import DeepSearchService, _bounded_result_facts
from app.research.models import CandidateSource, EvidenceEntry, ResearchLlmResponse, SourceStatus
from app.research.evidence_collection import EvidenceCollectionService
from app.research.settings import ResearchRuntimeSettings
from app.research.stages import ResearchStageRunner
from app.runtime.errors import ToolExecutionError
from app.tools.search_provider import SearchHit


def _source_id(url: str) -> str:
    return "src_" + hashlib.sha256(url.encode("utf-8")).hexdigest()[:16]


class StubProvider:
    def __init__(self, responses: dict[str, list[SearchHit]]) -> None:
        self.responses = responses
        self.calls: list[str] = []

    def search(self, query: str, _limit: int) -> list[SearchHit]:
        self.calls.append(query)
        return self.responses.get(query, [])


class StubFetcher:
    def __init__(self, content_by_url: dict[str, str]) -> None:
        self.content_by_url = content_by_url

    def fetch(self, url: str, _timeout: float, _max_bytes: int):
        content = self.content_by_url[url].encode("utf-8")
        return type("Response", (), {"content": content, "content_type": "text/plain", "final_url": url})()


class SequencedClient:
    def __init__(self, outputs: list[dict]) -> None:
        self.outputs = outputs
        self.requests = []

    def complete(self, request):
        self.requests.append(request)
        return ResearchLlmResponse(content=self.outputs.pop(0), modelAlias="deep-search-test", retryCount=0)


class WriterFailingClient(SequencedClient):
    """仅让最终综合写作失败，验证已验证证据仍能作为正式交付保存。"""

    def complete(self, request):
        if request.stage == "write":
            raise ToolExecutionError("research_llm_request_failed", "研究模型请求超时", {"category": "timeout"})
        return super().complete(request)


class StageFailingClient(SequencedClient):
    """让指定的内部研究节点失败，验证工作流在不伪造事实的前提下仍能交付 artifact。"""

    def __init__(self, outputs: list[dict], failing_stages: set[str]) -> None:
        super().__init__(outputs)
        self.failing_stages = failing_stages

    def complete(self, request):
        if request.stage in self.failing_stages:
            raise ToolExecutionError("research_llm_request_failed", "研究模型请求超时", {"category": "timeout"})
        return super().complete(request)


def _plan(query: str) -> dict:
    return {
        "schemaVersion": "ResearchPlan.v2",
        "questionStrategies": [{
            "questionIndex": 0, "informationNeed": "确认 observation 的必要内容和边界。",
            "researchDimensions": ["definition", "risk_limitation"],
            "preferredEvidenceTypes": ["official_documentation", "primary_source"],
            "freshnessNeed": "current_preferred",
        }],
        "queries": [{
            "query": query, "questionIndexes": [0], "researchDimension": "definition",
            "sourceIntent": "official_documentation", "purpose": "获得官方定义和运行时边界。",
        }],
    }


def _selection(url: str) -> dict:
    return {"schemaVersion": "SourceSelection.v3", "selectedSources": [{
        "sourceId": _source_id(url), "questionIndexes": [0], "coverageRole": "official_guidance",
        "diversityContribution": "补足官方说明。",
        "reason": "直接覆盖当前研究问题。",
    }]}


def _evidence(url: str, quote: str, claim: str) -> dict:
    return {"schemaVersion": "EvidenceMapping.v2", "evidence": [{
        "sourceId": _source_id(url), "questionIndexes": [0], "researchDimension": "definition",
        "claim": claim, "claimQualifier": "仅限来源所述范围。", "quote": quote,
        "evidenceType": "recommendation", "relation": "supports",
    }]}


def _review(action: str, query: str | None = None) -> dict:
    result = {
        "schemaVersion": "SufficiencyReview.v2",
        "coverage": [{
            "questionIndex": 0, "status": "partial" if action == "supplement_search" else "covered",
            "supportedEvidenceTypes": ["official_documentation"],
            "missingEvidenceTypes": ["primary_source"] if action == "supplement_search" else [],
            "freshnessConcern": False, "conflictStatus": "none",
            "rationale": "仍需补充一条独立可验证资料。" if action == "supplement_search" else "已有互补的可验证资料。",
        }],
        "action": action, "uncoveredQuestionIndexes": [0] if action == "supplement_search" else [],
        "gaps": [],
        "stopReason": "覆盖充分。" if action == "finish" else "需要补充独立来源。",
    }
    if action == "supplement_search":
        result["gaps"] = [{
            "gapId": "gap-independent-evidence", "questionIndex": 0, "gapType": "source_type",
            "priority": "high", "evidenceNeeded": "primary_source", "followupQuery": query,
            "followupQueryRationale": "补足当前问题缺少的独立可验证来源。",
        }]
    return result


def _zero_evidence_review() -> dict:
    """零候选仍必须经过 Coverage；这个 fixture 防止回归到直接跳过 review 的旧行为。"""
    return {
        "schemaVersion": "SufficiencyReview.v2",
        "coverage": [{
            "questionIndex": 0, "status": "missing", "supportedEvidenceTypes": [],
            "missingEvidenceTypes": ["official_documentation"], "freshnessConcern": False,
            "conflictStatus": "none", "rationale": "搜索没有返回可供验证的公开候选。",
        }],
        "action": "finish", "uncoveredQuestionIndexes": [0], "gaps": [],
        "stopReason": "未找到可验证候选，继续检索没有明确边际价值。",
    }


def _writer(first_url: str, second_url: str) -> dict:
    return {
        "schemaVersion": "DeepSearchReport.v1",
        "executiveSummary": "tool observation 应保留支持下一步决策的可执行事实，并明确安全边界。",
        "answerMarkdown": "# 研究结论\n\n应保留可执行事实和限制。[" + _source_id(first_url) + "]\n\n独立资料也强调输出边界。[" + _source_id(second_url) + "]",
        "citations": [
            {"sourceId": _source_id(first_url), "claim": "工具结果应帮助下一步决策。"},
            {"sourceId": _source_id(second_url), "claim": "输出应保留边界与限制。"},
        ],
        "limitations": ["此离线场景只验证受控资料。"],
    }


def _service(client: SequencedClient, provider: StubProvider, fetcher: StubFetcher, max_calls: int = 8) -> DeepSearchService:
    settings = ResearchRuntimeSettings(
        provider="openai-compatible", model="test", base_url="https://llm.example/v1", api_key="test-key",
        max_calls_per_run=max_calls, max_research_iterations=3,
    )
    runner = ResearchStageRunner(client=client, max_calls=settings.max_calls_per_run)
    return DeepSearchService(
        evidence_service=EvidenceCollectionService(search_provider=provider, fetcher=fetcher, stage_runner=runner),
        stage_runner=runner, settings=settings,
    )


def test_deep_search_accumulates_two_iterations_and_writes_cited_artifact(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("AI_AGENT_ARTIFACT_STORAGE_DIR", str(tmp_path / "artifacts"))
    first_url, second_url = "https://first.example/guide", "https://second.example/standard"
    initial, supplement = "tool observation guide", "tool observation safety boundary"
    provider = StubProvider({
        initial: [SearchHit("Guide", first_url, "first.example", "first", "mock", 1)],
        supplement: [SearchHit("Standard", second_url, "second.example", "second", "mock", 1)],
    })
    client = SequencedClient([
        _plan(initial), _selection(first_url), _evidence(first_url, "Observation must support the next decision.", "Observation 应支持下一步决策。"),
        _review("supplement_search", supplement), _selection(second_url), _evidence(second_url, "Output must state relevant boundaries.", "输出应说明相关边界。"),
        _review("finish"), _writer(first_url, second_url),
    ])
    service = _service(client, provider, StubFetcher({
        first_url: "Observation must support the next decision. SECRET_PAGE_BODY",
        second_url: "Output must state relevant boundaries. SECOND_SECRET_BODY",
    }))

    result = service.run_rich(DeepSearchStartRequest(topic="ReAct tool observation", researchDepth=ResearchDepth.STANDARD))
    stored = Path(tmp_path / "artifacts" / result.artifacts[0].storage_key).read_text(encoding="utf-8")

    assert result.status == DeepSearchStatus.COMPLETED
    assert sum(item["phase"] == "iteration_started" for item in result.stage_summaries) == 2
    assert provider.calls == [initial, supplement]
    assert len(result.evidence) == 2
    assert len(result.sources) == 2
    assert "SECRET_PAGE_BODY" not in stored and "SECOND_SECRET_BODY" not in stored
    assert initial in provider.calls
    assert "deepsearch-method.v1" in str(service.evidence_service.trace().model_dump(by_alias=True))


def test_deep_search_bounds_result_sources_and_keeps_referenced_facts() -> None:
    sources = [
        CandidateSource(
            sourceId=f"source-{index}", title=f"Source {index}", url=f"https://source-{index}.example",
            domain=f"source-{index}.example", provider="test", rank=index + 1, status=SourceStatus.FETCHED,
        )
        for index in range(65)
    ]
    evidence = [
        EvidenceEntry(
            evidenceId="evidence-64", sourceId="source-64", questionIndexes=[0],
            researchDimension="definition", claim="最后一个来源包含有效证据。",
            claimQualifier="仅限测试范围。", quote="verified evidence", evidenceType="fact",
            relation="supports", quoteVerified=True,
        )
    ]
    citations = [DeepSearchCitation(sourceId="source-64", claim="需要保留被引用的来源。")]

    result_sources, result_evidence = _bounded_result_facts(sources, evidence, citations)

    assert len(result_sources) == 48
    assert {item.source_id for item in result_sources} >= {"source-64"}
    assert [item.source_id for item in result_evidence] == ["source-64"]


def test_deep_search_rejects_duplicate_supplementary_query(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("AI_AGENT_ARTIFACT_STORAGE_DIR", str(tmp_path / "artifacts"))
    url, query = "https://first.example/guide", "duplicate query"
    provider = StubProvider({query: [SearchHit("Guide", url, "first.example", "first", "mock", 1)]})
    client = SequencedClient([
        _plan(query), _selection(url), _evidence(url, "A verified statement.", "有一条可验证陈述。"),
        _review("supplement_search", query), _writer(url, url),
    ])
    service = _service(client, provider, StubFetcher({url: "A verified statement."}))

    result = service.run_rich(DeepSearchStartRequest(topic="duplicate"))

    assert provider.calls == [query]
    assert result.stop_reason == "duplicate_supplementary_query"
    assert any("重复" in item for item in result.limitations)


def test_deep_search_stops_when_coverage_review_cannot_safely_drive_supplementary_search(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("AI_AGENT_ARTIFACT_STORAGE_DIR", str(tmp_path / "artifacts"))
    url, query = "https://first.example/guide", "review safety"
    provider = StubProvider({query: [SearchHit("Guide", url, "first.example", "first", "mock", 1)]})
    invalid_review = _review("supplement_search", "would be a second query")
    invalid_review["gaps"] = []
    client = SequencedClient([
        _plan(query), _selection(url), _evidence(url, "A verified statement.", "存在一条可验证陈述。"),
        invalid_review, _writer(url, url),
    ])
    service = _service(client, provider, StubFetcher({url: "A verified statement."}))

    result = service.run_rich(DeepSearchStartRequest(topic="review safety"))

    assert provider.calls == [query]
    assert result.stop_reason == "coverage_incomplete"
    assert result.status == DeepSearchStatus.COMPLETED
    assert result.research_outcome.value == "evidence_limited"
    assert any("稳定且明确的覆盖缺口" in item for item in result.limitations)


def test_deep_search_returns_evidence_insufficient_report_without_writer_call(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("AI_AGENT_ARTIFACT_STORAGE_DIR", str(tmp_path / "artifacts"))
    provider = StubProvider({"empty": []})
    client = SequencedClient([_plan("empty"), _zero_evidence_review()])
    service = _service(client, provider, StubFetcher({}))

    result = service.run_rich(DeepSearchStartRequest(topic="no public evidence", researchDepth=ResearchDepth.QUICK))

    assert result.status == DeepSearchStatus.COMPLETED
    assert result.research_outcome.value == "evidence_insufficient"
    assert result.stop_reason == "no_verified_evidence"
    assert result.evidence == []
    assert result.delivery_mode.value == "insufficient_evidence"
    assert provider.calls == ["empty"]


def test_rich_deep_search_uses_two_gap_driven_followups_and_emits_ordered_events(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("AI_AGENT_ARTIFACT_STORAGE_DIR", str(tmp_path / "artifacts"))
    first_url, second_url, third_url = "https://one.example/a", "https://two.example/b", "https://three.example/c"
    first_query, second_query, third_query = "first evidence", "second evidence", "third evidence"
    review_one = _review("supplement_search", second_query)
    review_one["gaps"][0]["gapId"] = "gap-source-type"
    review_two = _review("supplement_search", third_query)
    review_two["gaps"][0]["gapId"] = "gap-freshness"
    provider = StubProvider({
        first_query: [SearchHit("One", first_url, "one.example", "", "mock", 1)],
        second_query: [SearchHit("Two", second_url, "two.example", "", "mock", 1)],
        third_query: [SearchHit("Three", third_url, "three.example", "", "mock", 1)],
    })
    client = SequencedClient([
        _plan(first_query), _selection(first_url), _evidence(first_url, "First verified evidence.", "第一条可验证证据。"), review_one,
        _selection(second_url), _evidence(second_url, "Second verified evidence.", "第二条可验证证据。"), review_two,
        _selection(third_url), _evidence(third_url, "Third verified evidence.", "第三条可验证证据。"), _review("finish"),
        _writer(first_url, second_url),
    ])
    service = _service(client, provider, StubFetcher({
        first_url: "First verified evidence.", second_url: "Second verified evidence.", third_url: "Third verified evidence.",
    }), max_calls=12)
    execution = DeepSearchExecutionContext.create("caller-research-42")
    publisher = DeepSearchEventPublisher(execution)

    result = service.run_rich(
        DeepSearchStartRequest(topic="three pass", researchDepth=ResearchDepth.DEEP),
        publisher=publisher,
    )

    assert result.status == DeepSearchStatus.COMPLETED
    assert result.execution_id == "caller-research-42"
    assert provider.calls == [first_query, second_query, third_query]
    assert [event.sequence for event in publisher.events] == list(range(1, len(publisher.events) + 1))
    assert [event.phase for event in publisher.events].count(DeepSearchPhase.ITERATION_STARTED) == 3
    phases = [event.phase for event in publisher.events]
    assert DeepSearchPhase.SEARCH_STARTED in phases
    assert DeepSearchPhase.SEARCH_COMPLETED in phases
    assert DeepSearchPhase.SOURCE_SELECTION_COMPLETED in phases
    assert DeepSearchPhase.FETCH_STARTED in phases
    assert DeepSearchPhase.FETCH_COMPLETED in phases
    assert DeepSearchPhase.EVIDENCE_VERIFIED in phases
    assert publisher.events[-2].phase == DeepSearchPhase.ARTIFACT_CREATED
    assert publisher.events[-1].phase == DeepSearchPhase.RESEARCH_COMPLETED
    assert result.artifacts[0].artifact_type == "research_evidence_package"
    assert "SECRET" not in result.model_dump_json()


def test_rich_deep_search_emits_bounded_source_fetch_and_evidence_presentations(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("AI_AGENT_ARTIFACT_STORAGE_DIR", str(tmp_path / "artifacts"))
    url, query = "https://presentation.example/guide", "presentation contract"
    service = _service(
        SequencedClient([
            _plan(query),
            _selection(url),
            _evidence(url, "Verified presentation evidence.", "A quote that must remain bounded."),
            _review("finish"),
            _writer(url, url),
        ]),
        StubProvider({query: [SearchHit("Presentation guide", url, "presentation.example", "safe snippet", "mock", 1)]}),
        StubFetcher({url: "Verified presentation evidence. SECRET_PAGE_BODY"}),
    )
    publisher = DeepSearchEventPublisher(DeepSearchExecutionContext.create("presentation-test"))

    service.run_rich(
        DeepSearchStartRequest(topic="presentation", researchDepth=ResearchDepth.QUICK),
        publisher=publisher,
    )

    presentation_by_phase = {
        event.phase: event.presentation
        for event in publisher.events
        if event.presentation is not None
    }
    search = presentation_by_phase[DeepSearchPhase.SEARCH_COMPLETED]
    selection = presentation_by_phase[DeepSearchPhase.SOURCE_SELECTION_COMPLETED]
    fetched = presentation_by_phase[DeepSearchPhase.FETCH_COMPLETED]
    evidence = presentation_by_phase[DeepSearchPhase.EVIDENCE_VERIFIED]

    assert search["kind"] == "deep_search.search_results.v1"
    assert search["data"]["sources"][0]["url"] == url
    assert selection["data"]["sources"][0]["reason"]
    assert fetched["data"]["sources"][0]["contentLength"] > 0
    assert fetched["data"]["sources"][0]["truncated"] is False
    assert evidence["data"]["evidence"][0]["quotePreview"] == "Verified presentation evidence."
    serialized = json.dumps([event.presentation for event in publisher.events], ensure_ascii=False)
    assert "SECRET_PAGE_BODY" not in serialized
    assert "answerMarkdown" not in serialized


def test_rich_search_stops_early_when_coverage_is_sufficient(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("AI_AGENT_ARTIFACT_STORAGE_DIR", str(tmp_path / "artifacts"))
    url, query = "https://only.example/guide", "sufficient evidence"
    service = _service(
        SequencedClient([_plan(query), _selection(url), _evidence(url, "Verified evidence.", "可验证证据。"), _review("finish"), _writer(url, url)]),
        StubProvider({query: [SearchHit("Guide", url, "only.example", "", "mock", 1)]}),
        StubFetcher({url: "Verified evidence."}),
    )

    result = service.run_rich(DeepSearchStartRequest(topic="early stop", researchDepth=ResearchDepth.DEEP))

    assert result.status == DeepSearchStatus.COMPLETED
    assert result.stop_reason == "coverage_sufficient"
    assert result.stage_summaries.count(result.stage_summaries[0]) == 1
    assert sum(item["phase"] == "iteration_started" for item in result.stage_summaries) == 1


def test_rich_search_downgrades_model_claim_of_full_coverage_when_a_question_has_no_evidence(tmp_path: Path, monkeypatch) -> None:
    """最终 completed 受逐题证据事实约束，不能只因为模型输出 finish 就误报完成。"""
    monkeypatch.setenv("AI_AGENT_ARTIFACT_STORAGE_DIR", str(tmp_path / "artifacts"))
    url = "https://only.example/guide"
    query = "shared query"
    selection = {
        "schemaVersion": "SourceSelection.v3",
        "selectedSources": [{
            "sourceId": _source_id(url), "questionIndexes": [0, 1], "coverageRole": "official_guidance",
            "diversityContribution": "shared source",
            "reason": "the source is relevant to both planned questions",
        }],
    }
    evidence = _evidence(url, "Verified evidence for the first question.", "Only the first question is supported.")
    misleading_review = {
        "schemaVersion": "SufficiencyReview.v2",
        "coverage": [
            {
                "questionIndex": 0, "status": "covered", "supportedEvidenceTypes": ["official_documentation"],
                "missingEvidenceTypes": [], "freshnessConcern": False, "conflictStatus": "none",
                "rationale": "first question has verified evidence",
            },
        ],
        "action": "finish", "uncoveredQuestionIndexes": [], "gaps": [], "stopReason": "model said finish",
    }
    plan = _plan(query)
    plan["questionStrategies"].append({
        "questionIndex": 1, "informationNeed": "second", "researchDimensions": ["definition"],
        "preferredEvidenceTypes": ["official_documentation"], "freshnessNeed": "unspecified",
    })
    plan["queries"][0]["questionIndexes"] = [0, 1]
    service = _service(
        SequencedClient([plan, selection, evidence, misleading_review, _writer(url, url)]),
        StubProvider({query: [SearchHit("Guide", url, "only.example", "", "mock", 1)]}),
        StubFetcher({url: "Verified evidence for the first question."}),
    )

    result = service.run_rich(DeepSearchStartRequest(
        topic="coverage fact check",
        questions=["first", "second"],
        researchDepth=ResearchDepth.QUICK,
    ))

    assert result.status == DeepSearchStatus.COMPLETED
    assert result.research_outcome.value == "evidence_limited"
    assert result.stop_reason == "coverage_incomplete"
    assert result.coverage_review["uncoveredQuestionIndexes"] == [1]
    assert result.coverage_review["coverage"][1]["status"] == "missing"
    assert any("Python 已按逐题事实补为未覆盖" in item for item in result.limitations)


def test_rich_search_keeps_limitations_when_final_iteration_has_a_valid_gap(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("AI_AGENT_ARTIFACT_STORAGE_DIR", str(tmp_path / "artifacts"))
    first_url, second_url = "https://one.example/a", "https://two.example/b"
    first_query, second_query, third_query = "first", "second", "third should not run"
    review_one = _review("supplement_search", second_query)
    review_one["gaps"][0]["gapId"] = "gap-one"
    review_two = _review("supplement_search", third_query)
    review_two["gaps"][0]["gapId"] = "gap-two"
    service = _service(
        SequencedClient([
            _plan(first_query), _selection(first_url), _evidence(first_url, "First verified evidence.", "第一条。"), review_one,
            _selection(second_url), _evidence(second_url, "Second verified evidence.", "第二条。"), review_two,
            _writer(first_url, second_url),
        ]),
        StubProvider({
            first_query: [SearchHit("One", first_url, "one.example", "", "mock", 1)],
            second_query: [SearchHit("Two", second_url, "two.example", "", "mock", 1)],
        }),
        StubFetcher({first_url: "First verified evidence.", second_url: "Second verified evidence."}),
    )

    result = service.run_rich(DeepSearchStartRequest(topic="limit", researchDepth=ResearchDepth.STANDARD))

    assert result.status == DeepSearchStatus.COMPLETED
    assert result.research_outcome.value == "evidence_limited"
    assert result.stop_reason == "iteration_limit_reached"
    assert third_query not in service.evidence_service._search_provider.calls
    assert any("最终轮次" in item for item in result.limitations)


def test_rich_search_cancellation_returns_controlled_terminal_result(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("AI_AGENT_ARTIFACT_STORAGE_DIR", str(tmp_path / "artifacts"))
    token = DeepSearchCancellationToken()
    token.cancel("test cancellation")
    service = _service(SequencedClient([]), StubProvider({}), StubFetcher({}))

    result = service.run_rich(DeepSearchStartRequest(topic="cancel"), cancellation=token)

    assert result.status == DeepSearchStatus.CANCELLED
    assert result.stop_reason == "deep_search_cancelled"


def test_writer_failure_delivers_formal_evidence_only_artifact_instead_of_returning_a_retryable_half_result(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("AI_AGENT_ARTIFACT_STORAGE_DIR", str(tmp_path / "artifacts"))
    url, query = "https://writer.example/guide", "writer evidence"
    service = _service(
        WriterFailingClient([_plan(query), _selection(url), _evidence(url, "Verified writer evidence.", "写作降级仍必须保留已验证证据。"), _review("finish")]),
        StubProvider({query: [SearchHit("Guide", url, "writer.example", "", "mock", 1)]}),
        StubFetcher({url: "Verified writer evidence."}),
        max_calls=12,
    )

    result = service.run_rich(DeepSearchStartRequest(topic="writer fallback", researchDepth=ResearchDepth.QUICK))

    # 覆盖已经完成时，Writer 的确定性降级不应把研究事实降级为 partial。
    assert result.status == DeepSearchStatus.COMPLETED
    assert result.delivery_mode.value == "evidence_only"
    assert result.delivery_disposition.value == "terminal_completed"
    assert "当前研究范围已终结" in result.summary
    assert "最终研究写作未完成" not in result.summary
    assert result.artifacts


def test_selection_timeout_uses_controlled_fallback_and_still_delivers_verified_artifact(tmp_path: Path, monkeypatch) -> None:
    """选源节点超时不能把已取得的候选来源和后续研究机会丢给 Java/ReAct。"""
    monkeypatch.setenv("AI_AGENT_ARTIFACT_STORAGE_DIR", str(tmp_path / "artifacts"))
    url, query = "https://selection.example/guide", "selection fallback"
    service = _service(
        StageFailingClient([
            _plan(query),
            _evidence(url, "Verified fallback selection evidence.", "选源降级后仍需通过 quote 验证。"),
            _review("finish"),
            _writer(url, url),
        ], {"select"}),
        StubProvider({query: [SearchHit("Guide", url, "selection.example", "", "mock", 1)]}),
        StubFetcher({url: "Verified fallback selection evidence."}),
    )

    result = service.run_rich(DeepSearchStartRequest(topic="selection timeout", researchDepth=ResearchDepth.QUICK))

    assert result.status == DeepSearchStatus.COMPLETED
    assert result.artifacts
    assert len(result.evidence) == 1
    assert any("来源选择模型本轮未完成" in item for item in result.limitations)


def test_grounding_timeout_preserves_fetched_facts_but_delivers_insufficient_evidence_artifact(tmp_path: Path, monkeypatch) -> None:
    """归因节点失败时不能伪造证据，也不能因内部超时取消研究交付。"""
    monkeypatch.setenv("AI_AGENT_ARTIFACT_STORAGE_DIR", str(tmp_path / "artifacts"))
    url, query = "https://ground.example/guide", "grounding fallback"
    service = _service(
        StageFailingClient([
            _plan(query),
            _selection(url),
            _zero_evidence_review(),
        ], {"ground"}),
        StubProvider({query: [SearchHit("Guide", url, "ground.example", "", "mock", 1)]}),
        StubFetcher({url: "Fetched text that is not automatically evidence."}),
    )

    result = service.run_rich(DeepSearchStartRequest(topic="grounding timeout", researchDepth=ResearchDepth.QUICK))

    assert result.status == DeepSearchStatus.COMPLETED
    assert result.delivery_mode.value == "insufficient_evidence"
    assert result.artifacts
    assert result.evidence == []
    assert any("证据归因模型本轮未完成" in item for item in result.limitations)


def test_coverage_timeout_uses_deterministic_snapshot_and_delivers_existing_evidence(tmp_path: Path, monkeypatch) -> None:
    """覆盖复查失败时应停止补搜、保留逐题事实，而不是让工具返回可重试失败。"""
    monkeypatch.setenv("AI_AGENT_ARTIFACT_STORAGE_DIR", str(tmp_path / "artifacts"))
    url, query = "https://coverage.example/guide", "coverage fallback"
    service = _service(
        StageFailingClient([
            _plan(query),
            _selection(url),
            _evidence(url, "Verified coverage fallback evidence.", "覆盖降级不会丢弃已验证证据。"),
            _writer(url, url),
        ], {"review"}),
        StubProvider({query: [SearchHit("Guide", url, "coverage.example", "", "mock", 1)]}),
        StubFetcher({url: "Verified coverage fallback evidence."}),
    )

    result = service.run_rich(DeepSearchStartRequest(topic="coverage timeout", researchDepth=ResearchDepth.QUICK))

    assert result.status == DeepSearchStatus.COMPLETED
    assert result.artifacts
    assert result.coverage_review["action"] == "finish"
    assert result.coverage_review["coverage"][0]["status"] == "partial"
    assert any("覆盖复查模型本轮未完成" in item for item in result.limitations)
