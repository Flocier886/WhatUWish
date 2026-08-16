"""DeepSearch 的单一研究内核。

这里是独立 Rich Research Agent 的编排层。它复用已有的研究节点和证据基础设施，
但不依赖 Java Tool、ledger、replay 或前端对象；旧同步工具仅是它的暂时包装。
"""

from __future__ import annotations

import json
import hashlib
from dataclasses import dataclass
from typing import Any

from app.deepsearch.execution import (
    DeepSearchCancellationToken,
    DeepSearchEventPublisher,
    DeepSearchExecutionContext,
)
from app.deepsearch.models import (
    DEEP_SEARCH_ARTIFACT_VERSION,
    DeepSearchArtifactDescriptor,
    DeepSearchCallerAction,
    DeepSearchEvent,
    DeepSearchDeliveryDisposition,
    DeepSearchDeliveryMode,
    DeepSearchPhase,
    DeepSearchResearchOutcome,
    DeepSearchResult,
    DeepSearchRunResult,
    DeepSearchRunState,
    DeepSearchStartRequest,
    DeepSearchStatus,
    DeepSearchReport,
    ResearchDepth,
)
from app.deepsearch.nodes.coverage import CoverageNode
from app.deepsearch.nodes.grounding import GroundingNode
from app.deepsearch.nodes.iteration import IterationNode
from app.deepsearch.nodes.planner import PlannerNode
from app.deepsearch.nodes.source_triage import SourceTriageNode
from app.deepsearch.nodes.writer import WriterNode
from app.deepsearch.presentation import build_presentation
from app.research.evidence_collection import EvidenceCollectionService
from app.research.settings import ResearchRuntimeSettings
from app.research.stages import ResearchStageRunner
from app.runtime.artifact_storage import ArtifactStorageError, ArtifactStorageScope, StoredArtifact, persist_text
from app.runtime.errors import ToolExecutionError
from app.tools.search_provider import create_search_provider
from app.tools.content_fetcher import ResearchContentFetcher
from app.research.llm_client import OpenAiCompatibleResearchLlmClient


MAX_RESULT_SOURCES = 48
MAX_RESULT_EVIDENCE = 48
MAX_RESULT_LIMITATIONS = 24


@dataclass
class DeepSearchService:
    """以显式状态运行质量优先、多轮缺口驱动的独立研究工作流。"""

    evidence_service: EvidenceCollectionService
    stage_runner: ResearchStageRunner
    settings: ResearchRuntimeSettings

    def run_rich(
        self,
        request: DeepSearchStartRequest,
        *,
        cancellation: DeepSearchCancellationToken | None = None,
        publisher: DeepSearchEventPublisher | None = None,
    ) -> DeepSearchResult:
        """独立 Rich API 入口，返回不含 Java 领域字段的最终结果。"""
        execution = publisher.context if publisher is not None else DeepSearchExecutionContext.create(request.execution_id)
        active_publisher = publisher or DeepSearchEventPublisher(execution)
        token = cancellation or DeepSearchCancellationToken()
        try:
            internal = self._execute(
                request=request,
                scope=ArtifactStorageScope(execution_id=execution.research_execution_id, caller_scope="rich-api"),
                execution=execution,
                publisher=active_publisher,
                cancellation=token,
            )
            return self._result_from_internal(internal, execution, active_publisher.events)
        except ToolExecutionError as exc:
            status = DeepSearchStatus.CANCELLED if exc.error_code == "deep_search_cancelled" else DeepSearchStatus.FAILED
            phase = DeepSearchPhase.RESEARCH_CANCELLED if status == DeepSearchStatus.CANCELLED else DeepSearchPhase.RESEARCH_FAILED
            active_publisher.emit(
                phase,
                status,
                exc.error_message,
                {"errorCode": exc.error_code},
            )
            return DeepSearchResult(
                executionId=execution.echo_execution_id,
                researchExecutionId=execution.research_execution_id,
                status=status,
                deliveryDisposition=failure_disposition(exc),
                researchOutcome=DeepSearchResearchOutcome.EVIDENCE_INSUFFICIENT,
                callerAction=failure_caller_action(exc),
                researchScopeFingerprint=research_scope_fingerprint(request),
                deliveryMode=DeepSearchDeliveryMode.INSUFFICIENT_EVIDENCE,
                summary=exc.error_message,
                presentationSummary=_presentation_summary(exc.error_message, []),
                stopReason=exc.error_code,
                limitations=[exc.error_message],
                stageSummaries=_stage_summaries(active_publisher.events),
            )

    def _execute(
        self,
        *,
        request: DeepSearchStartRequest,
        scope: ArtifactStorageScope,
        execution: DeepSearchExecutionContext,
        publisher: DeepSearchEventPublisher,
        cancellation: DeepSearchCancellationToken,
    ) -> DeepSearchRunResult:
        cancellation.raise_if_cancelled()
        evidence_request = request.as_evidence_request()
        # 深度控制研究轮次和基础饱和度；未显式收紧预算时，还必须给每一个用户问题
        # 留出至少一次检索与正文获取机会，不能把 "quick" 误实现为“前三题优先”。
        budget = self.evidence_service.build_budget(
            evidence_request,
            defaults=_depth_budget_defaults(request.research_depth),
        )
        state = DeepSearchRunState(
            request=request,
            request_for_evidence=evidence_request,
            budget=budget,
            max_iterations=self._max_iterations(request.research_depth),
        )
        publisher.emit(
            DeepSearchPhase.RESEARCH_STARTED,
            DeepSearchStatus.RUNNING,
            "DeepSearch 已启动，正在建立研究计划。",
            {"researchDepth": request.research_depth.value, "maxIterations": state.max_iterations},
        )

        cancellation.raise_if_cancelled()
        PlannerNode().run(self.evidence_service, state)
        publisher.emit(
            DeepSearchPhase.PLAN_COMPLETED,
            DeepSearchStatus.RUNNING,
            "研究计划已完成，开始执行首轮检索。",
            {"questionCount": len(state.brief.questions) if state.brief else 0, "plannedQueryCount": len(state.plan.queries) if state.plan else 0},
        )

        pending_queries = IterationNode.initial_queries(state)
        while pending_queries and state.iteration_number < state.max_iterations:
            cancellation.raise_if_cancelled()
            state.iteration_number += 1
            publisher.emit(
                DeepSearchPhase.ITERATION_STARTED,
                DeepSearchStatus.RUNNING,
                f"第 {state.iteration_number} 轮研究已开始。",
                {"iteration": state.iteration_number, "queryCount": len(pending_queries)},
            )

            cancellation.raise_if_cancelled()
            publisher.emit(
                DeepSearchPhase.SEARCH_STARTED,
                DeepSearchStatus.RUNNING,
                f"第 {state.iteration_number} 轮开始执行网页搜索。",
                {"iteration": state.iteration_number, "queryCount": len(pending_queries)},
            )
            new_sources = SourceTriageNode().run(
                self.evidence_service,
                state,
                pending_queries,
                before_side_effect=cancellation.raise_if_cancelled,
            )
            publisher.emit(
                DeepSearchPhase.SEARCH_COMPLETED,
                DeepSearchStatus.RUNNING,
                f"第 {state.iteration_number} 轮检索和来源筛选完成。",
                {
                    "iteration": state.iteration_number,
                    "newSourceCount": len(new_sources),
                    "sourceCount": len(state.sources),
                },
                build_presentation(
                    DeepSearchPhase.SEARCH_COMPLETED,
                    state,
                    {"iteration": state.iteration_number, "queries": pending_queries},
                ),
            )

            cancellation.raise_if_cancelled()
            outcome = GroundingNode().run(
                self.evidence_service,
                state,
                new_sources,
                before_side_effect=cancellation.raise_if_cancelled,
                on_progress=lambda phase, data: self._emit_collection_progress(
                    publisher,
                    state,
                    phase,
                    data,
                ),
            )
            if outcome is None:
                self._emit_collection_progress(publisher, state, "source_selection_completed", {"selectedCount": 0})
                self._emit_collection_progress(publisher, state, "fetch_completed", {"selectedCount": 0, "fetchedCount": 0})
                self._emit_collection_progress(publisher, state, "evidence_verified", {"newEvidenceCount": 0, "evidenceCount": len(state.evidence)})
                new_evidence_count = 0
            else:
                new_evidence_count = len(outcome.evidence)

            cancellation.raise_if_cancelled()
            CoverageNode().run(self.evidence_service, state)
            publisher.emit(
                DeepSearchPhase.COVERAGE_REVIEWED,
                DeepSearchStatus.RUNNING,
                f"第 {state.iteration_number} 轮覆盖审查完成。",
                _coverage_event_data(state),
            )
            state.iterations.append(self._iteration_snapshot(state, pending_queries, len(new_sources), new_evidence_count))
            pending_queries = IterationNode.next_queries(state)

        if not state.stop_reason:
            if not state.evidence:
                state.stop_reason = "no_verified_evidence"
                state.limitations.append("没有获得可定位的公开证据，无法形成可靠研究结论。")
            elif state.iteration_number >= state.max_iterations:
                state.stop_reason = "iteration_limit_reached"
                state.limitations.append("达到本次研究深度对应的最终轮次，剩余缺口已作为限制保留。")
            else:
                state.stop_reason = "coverage_completed"

        state.research_outcome = _research_outcome(state)
        cancellation.raise_if_cancelled()
        report = self._write_report(state)
        cancellation.raise_if_cancelled()
        artifact = self._persist_evidence_package(state, report, scope)
        descriptor = self._descriptor(artifact, report, state)
        publisher.emit(
            DeepSearchPhase.ARTIFACT_CREATED,
            DeepSearchStatus.RUNNING,
            "研究证据包已原子保存，可供后续报告交付能力复用。",
            {"artifact": descriptor.model_dump(by_alias=True)},
            build_presentation(DeepSearchPhase.ARTIFACT_CREATED, state, artifact=descriptor),
        )
        # artifact 已成功保存即表示这个有界研究工作流已交付。覆盖和证据限制通过 researchOutcome/limitations 表达，
        # 而不再误导 Java 将正式交付当成需要重调的半失败。
        status = "completed"
        publisher.emit(
            DeepSearchPhase.RESEARCH_COMPLETED,
            DeepSearchStatus.COMPLETED,
            report.executive_summary,
            {
                "status": status,
                "stopReason": state.stop_reason,
                "evidenceCount": len(state.evidence),
                "researchOutcome": state.research_outcome.value,
                "summary": report.executive_summary,
            },
            build_presentation(
                DeepSearchPhase.RESEARCH_COMPLETED,
                state,
                {
                    "status": status,
                    "stopReason": state.stop_reason,
                    "evidenceCount": len(state.evidence),
                    "researchOutcome": state.research_outcome.value,
                    "summary": report.executive_summary,
                },
            ),
        )
        return DeepSearchRunResult(state=state, report=report, artifact=artifact, status=status)

    def _max_iterations(self, depth: ResearchDepth) -> int:
        # 与搜索/抓取预算一致：深度定义产品上限，运行时配置仅提供安全护栏，调用方
        # 只能选择更少轮次，不能把 quick 扩展为多轮研究。
        service_limit = min(self.settings.max_research_iterations, _depth_limit(depth))
        return service_limit

    @staticmethod
    def _iteration_snapshot(state: DeepSearchRunState, queries, source_count: int, evidence_count: int):
        from app.deepsearch.models import DeepSearchIteration

        review = state.review
        return DeepSearchIteration(
            number=state.iteration_number,
            queries=[item.query for item in queries],
            source_count=source_count,
            evidence_count=evidence_count,
            review_action=review.action if review else None,
            review_summary=review.stop_reason if review else "没有可验证 evidence，无法完成覆盖审查。",
        )

    @staticmethod
    def _emit_collection_progress(
        publisher: DeepSearchEventPublisher,
        state: DeepSearchRunState,
        phase: str,
        data: dict[str, object],
    ) -> None:
        """将证据层完成的动作投影为追加阶段事实，而不让证据层依赖 SSE transport。"""
        mapping = {
            "source_selection_completed": (DeepSearchPhase.SOURCE_SELECTION_COMPLETED, "来源选择完成。"),
            "fetch_started": (DeepSearchPhase.FETCH_STARTED, "开始抓取已选择来源的公开正文。"),
            "fetch_completed": (DeepSearchPhase.FETCH_COMPLETED, "来源正文抓取完成。"),
            "evidence_verified": (DeepSearchPhase.EVIDENCE_VERIFIED, "可定位证据校验完成。"),
        }
        event = mapping.get(phase)
        if event is not None:
            safe_data = {
                "iteration": state.iteration_number,
                **{
                    key: value
                    for key, value in data.items()
                    if key in {"selectedCount", "fetchedCount", "newEvidenceCount", "evidenceCount", "usedFallback", "fallbackReason"}
                },
            }
            publisher.emit(
                event[0],
                DeepSearchStatus.RUNNING,
                f"第 {state.iteration_number} 轮{event[1]}",
                safe_data,
                build_presentation(event[0], state, data),
            )

    def _write_report(self, state: DeepSearchRunState) -> DeepSearchReport:
        if not state.evidence:
            state.delivery_mode = DeepSearchDeliveryMode.INSUFFICIENT_EVIDENCE
            return DeepSearchReport(
                executiveSummary="未找到足以支撑可靠研究结论的可验证公开证据。",
                answerMarkdown=self._insufficient_markdown(state),
                citations=[],
                limitations=_unique(state.limitations),
            )
        # Writer 自己管理富输入、裁剪重试与确定性证据包。服务层只消费已经完成的正式交付，
        # 不能再把一次模型写作失败包装为“主 Agent 还应继续研究”。
        return WriterNode().run(self.stage_runner, state, self.settings.writer)

    @staticmethod
    def _insufficient_markdown(state: DeepSearchRunState) -> str:
        lines = ["# 研究证据包", "", "## 结论", "当前公开资料不足以形成可靠结论。", "", "## 限制"]
        lines.extend(f"- {item}" for item in _unique(state.limitations)[:12])
        return "\n".join(lines)

    def _persist_evidence_package(self, state: DeepSearchRunState, report: DeepSearchReport, scope: ArtifactStorageScope) -> StoredArtifact:
        source_by_id = {source.source_id: source for source in state.sources}
        citations = [
            {"sourceId": item.source_id, "claim": item.claim, "title": source_by_id[item.source_id].title, "url": source_by_id[item.source_id].url}
            for item in report.citations if item.source_id in source_by_id
        ]
        payload = {
            "schemaVersion": DEEP_SEARCH_ARTIFACT_VERSION,
            "topic": state.request.topic,
            "status": state.stop_reason,
            "deliveryMode": state.delivery_mode.value,
            "researchOutcome": state.research_outcome.value,
            "iterations": state.iteration_number,
            "researchPlan": state.plan.model_dump(by_alias=True) if state.plan else None,
            "executiveSummary": report.executive_summary,
            "answer": report.answer_markdown,
            "citations": citations,
            "verifiedEvidence": [item.model_dump(by_alias=True) for item in state.evidence],
            "coverageReview": state.review.model_dump(by_alias=True) if state.review else None,
            "limitations": _unique(state.limitations + report.limitations),
            "sources": [{"sourceId": source.source_id, "title": source.title, "url": source.url, "domain": source.domain, "status": source.status.value} for source in state.sources],
        }
        lines = ["# 研究证据包", "", "## 研究摘要", report.executive_summary, "", "## 基于证据的整理", report.answer_markdown, "", "## 引用来源"]
        lines.extend(f"- [{item['sourceId']}] {item['title']} - {item['url']}" for item in citations)
        lines.extend(["", "## 研究限制"])
        lines.extend(f"- {item}" for item in _unique(state.limitations + report.limitations)[:12])
        lines.extend(["", f"<!-- {DEEP_SEARCH_ARTIFACT_VERSION}", json.dumps(payload, ensure_ascii=False, separators=(",", ":")), "-->"])
        try:
            return persist_text("\n".join(lines), "research-evidence-package.md", scope)
        except (ArtifactStorageError, OSError, ValueError) as exc:
            raise ToolExecutionError("deep_search_artifact_save_failed", "DeepSearch 研究证据包无法保存为 artifact。") from exc

    def _descriptor(self, artifact: StoredArtifact, report: DeepSearchReport, state: DeepSearchRunState) -> DeepSearchArtifactDescriptor:
        return DeepSearchArtifactDescriptor(
            artifactId=artifact.artifact_id,
            name="research-evidence-package",
            artifactType="research_evidence_package",
            artifactRole="output",
            visibility="visible",
            sourceType="deep_search",
            sourceName="deep_search_tool",
            fileName=artifact.file_name,
            storageType=artifact.storage_type,
            storageKey=artifact.storage_key,
            storageRef=artifact.storage_ref,
            contentSummary=report.executive_summary,
            mimeType=artifact.mime_type,
            fileSize=artifact.file_size,
            fileHash=artifact.file_hash,
            metadata={"schemaVersion": DEEP_SEARCH_ARTIFACT_VERSION, "iterations": state.iteration_number, "evidenceCount": len(state.evidence), "deliveryMode": state.delivery_mode.value, "researchOutcome": state.research_outcome.value},
        )

    def _result_from_internal(self, internal: DeepSearchRunResult, execution: DeepSearchExecutionContext, events: list[DeepSearchEvent]) -> DeepSearchResult:
        state = internal.state
        result_sources, result_evidence = _bounded_result_facts(
            state.sources, state.evidence, internal.report.citations
        )
        return DeepSearchResult(
            executionId=execution.echo_execution_id,
            researchExecutionId=execution.research_execution_id,
            status=DeepSearchStatus.COMPLETED,
            deliveryDisposition=DeepSearchDeliveryDisposition.TERMINAL_COMPLETED,
            researchOutcome=state.research_outcome,
            callerAction=DeepSearchCallerAction.NONE,
            researchScopeFingerprint=research_scope_fingerprint(state.request),
            deliveryMode=state.delivery_mode,
            summary=internal.report.executive_summary,
            presentationSummary=_presentation_summary(internal.report.executive_summary, state.limitations + internal.report.limitations),
            sources=[{"sourceId": item.source_id, "title": item.title, "url": item.url, "domain": item.domain, "status": item.status.value} for item in result_sources],
            evidence=[item.model_dump(by_alias=True) for item in result_evidence],
            coverageReview=state.review.model_dump(by_alias=True) if state.review else None,
            limitations=_unique(state.limitations + internal.report.limitations)[:MAX_RESULT_LIMITATIONS],
            stopReason=state.stop_reason or "research_completed",
            stageSummaries=_stage_summaries(events),
            artifacts=[self._descriptor(internal.artifact, internal.report, state)],
        )


def _bounded_result_facts(sources, evidence, citations):
    """优先保留被结论或证据引用的来源，并维持结果合同的有界输出。"""
    source_by_id = {item.source_id: item for item in sources}
    priority_ids = _unique([
        *[item.source_id for item in citations],
        *[item.source_id for item in evidence],
    ])
    selected = []
    selected_ids: set[str] = set()
    for source_id in priority_ids:
        source = source_by_id.get(source_id)
        if source is None or source_id in selected_ids:
            continue
        selected.append(source)
        selected_ids.add(source_id)
        if len(selected) == MAX_RESULT_SOURCES:
            break
    if len(selected) < MAX_RESULT_SOURCES:
        for source in sources:
            if source.source_id in selected_ids:
                continue
            selected.append(source)
            selected_ids.add(source.source_id)
            if len(selected) == MAX_RESULT_SOURCES:
                break
    bounded_evidence = [item for item in evidence if item.source_id in selected_ids][:MAX_RESULT_EVIDENCE]
    return selected, bounded_evidence


def _depth_limit(depth: ResearchDepth) -> int:
    return {ResearchDepth.QUICK: 1, ResearchDepth.STANDARD: 2, ResearchDepth.DEEP: 3}[depth]


def _depth_budget_defaults(depth: ResearchDepth) -> tuple[int, int, int]:
    """Return the fixed internal budget for a public research mode.

    A larger question set never expands a mode budget. The planner must merge queries inside
    the tool and retain a retrieval entry point for every question; Rich API callers cannot
    override search, candidate, fetch, or iteration budgets.
    """
    return {
        ResearchDepth.QUICK: (3, 5, 3),
        ResearchDepth.STANDARD: (6, 6, 5),
        ResearchDepth.DEEP: (10, 8, 8),
    }[depth]


def _coverage_event_data(state: DeepSearchRunState) -> dict[str, Any]:
    review = state.review
    gaps = review.gaps if review else []
    return {
        "iteration": state.iteration_number,
        "evidenceCount": len(state.evidence),
        "action": review.action if review else "finish",
        "remainingGaps": [{"gapId": item.gap_id, "questionIndex": item.question_index, "gapType": item.gap_type.value, "priority": item.priority.value} for item in gaps],
    }


def _stage_summaries(events: list[DeepSearchEvent]) -> list[dict[str, Any]]:
    return [{"sequence": event.sequence, "phase": event.phase.value, "status": event.status.value, "summary": event.summary} for event in events]


def _unique(items: list[str]) -> list[str]:
    return list(dict.fromkeys(item for item in items if item))


def research_scope_fingerprint(request: DeepSearchStartRequest) -> str:
    """只基于用户研究范围计算稳定标识，不含 executionId、预算、密钥或内部状态。"""
    payload = {
        "topic": " ".join(request.topic.casefold().split()),
        "questions": [" ".join(item.casefold().split()) for item in request.questions],
        "language": (request.language or "").casefold(),
        "preferredDomains": sorted(item.casefold() for item in request.preferred_domains),
        "researchDepth": request.research_depth.value,
    }
    digest = hashlib.sha256(json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")).hexdigest()
    return f"sha256:{digest}"


def failure_disposition(error: ToolExecutionError) -> DeepSearchDeliveryDisposition:
    """只有调用方能改变的前提才请求 Java ReAct 行动。

    Rich API 路由和研究内核必须共享这份分类，避免同一个错误因发生位置不同而
    在 Java observation 中变成相反的行动建议。
    """
    if failure_caller_action(error) != DeepSearchCallerAction.USE_OTHER_CAPABILITY:
        return DeepSearchDeliveryDisposition.CALLER_ACTION_REQUIRED
    return DeepSearchDeliveryDisposition.FAILED_UNRECOVERABLE


def failure_caller_action(error: ToolExecutionError) -> DeepSearchCallerAction:
    """把外部前提转为 Java 可理解的少量行动。模型计划、选源和 writer 的可恢复问题必须由 Python 内部降级，不得将其泄漏给调用方。
    """
    code = error.error_code
    if code in {
        "deep_search_request_invalid", "research_llm_not_configured", "search_provider_not_configured",
        "search_provider_invalid_config", "search_provider_not_supported",
    }:
        return DeepSearchCallerAction.CHECK_CONFIGURATION
    if code == "search_provider_auth_failed" or error.diagnostics.get("category") == "authentication_failed":
        return DeepSearchCallerAction.REFRESH_OR_REPLACE_CREDENTIALS
    if code == "search_provider_rate_limited":
        return DeepSearchCallerAction.WAIT_FOR_PROVIDER_QUOTA
    if code in {"search_provider_timeout", "search_provider_request_failed", "search_provider_response_invalid"}:
        return DeepSearchCallerAction.RETRY_LATER
    return DeepSearchCallerAction.USE_OTHER_CAPABILITY


def _research_outcome(state: DeepSearchRunState) -> DeepSearchResearchOutcome:
    if not state.evidence:
        return DeepSearchResearchOutcome.EVIDENCE_INSUFFICIENT
    if state.stop_reason in {"coverage_completed", "coverage_sufficient"}:
        return DeepSearchResearchOutcome.EVIDENCE_SUFFICIENT
    return DeepSearchResearchOutcome.EVIDENCE_LIMITED


def _presentation_summary(summary: str, limitations: list[str]) -> str:
    """为未来展示保留的安全短摘要，不承担实时进度或完整回放。"""
    text = " ".join(summary.split())[:900]
    if limitations:
        text += " 限制：" + "；".join(" ".join(item.split())[:120] for item in _unique(limitations)[:3])
    return text[:1200]


def create_deep_search_service(settings: ResearchRuntimeSettings | None = None) -> DeepSearchService:
    """创建独立 DeepSearch 服务，供 Rich API 与旧包装共享同一组运行依赖。"""
    active_settings = settings or ResearchRuntimeSettings.load()
    runner = ResearchStageRunner(
        client=OpenAiCompatibleResearchLlmClient(active_settings),
        max_calls=active_settings.max_calls_per_run,
    )
    evidence_service = EvidenceCollectionService(
        search_provider=create_search_provider(),
        fetcher=ResearchContentFetcher(),
        stage_runner=runner,
        max_context_chars=active_settings.max_context_chars,
        max_searches=active_settings.max_searches,
        max_results_per_search=active_settings.max_results_per_search,
        max_fetches=active_settings.max_fetches,
        search_concurrency=active_settings.search_concurrency,
        fetch_concurrency=active_settings.fetch_concurrency,
    )
    return DeepSearchService(evidence_service=evidence_service, stage_runner=runner, settings=active_settings)
