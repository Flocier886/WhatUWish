"""研究证据 Rich Tool 的受控工作流编排。

本模块只负责把固定的研究状态机编排为一次工具执行。LLM 可以在 plan、select、ground、review
四个节点提出结构化判断，但不能直接访问网络、改变预算、保存 artifact 或绕过证据校验。
"""

from __future__ import annotations

import hashlib
import logging
import os
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass, field
from typing import Callable, Protocol

from app.research.models import (
    CandidateSource,
    CoverageStatus,
    EffectiveBudget,
    EvidenceEntry,
    EvidenceMapping,
    FetchResult,
    PlannedQuery,
    QuestionCoverage,
    QuestionStrategy,
    ResearchBrief,
    ResearchDimension,
    ResearchPlan,
    ResearchRequest,
    SOURCE_SELECTION_VERSION,
    SourceCoverageRole,
    SourceIntent,
    SourceSelection,
    SourceStatus,
    SufficiencyReview,
)
from app.research.stages import ResearchStageRunner
from app.runtime.errors import ToolExecutionError
from app.tools.search_provider import SearchProvider, normalize_public_http_url
from app.tools.web_fetch import DEFAULT_FETCH_TIMEOUT_SECONDS, DEFAULT_MAX_RESPONSE_BYTES, WebFetchTool


DEFAULT_MAX_SEARCHES = 2
DEFAULT_MAX_RESULTS_PER_SEARCH = 3
DEFAULT_MAX_FETCHES = 2
# DeepSearch 的内部证据工作集上限，不影响 web_fetch 真实 artifact 的完整存储。
DEFAULT_MAX_FETCH_CONTENT_CHARS = 20_000
logger = logging.getLogger(__name__)


@dataclass
class EvidenceCollectionOutcome:
    """一次选源、抓取和归因的受控结果，供编排层形成真实阶段事实。

    该对象只保留计数、来源状态和已验证 evidence，不保存 prompt、网页原文或原始模型响应。
    它不是对外 API DTO，也不承担 Java ledger / 前端展示职责。
    """

    fetched: list[FetchResult]
    evidence: list[EvidenceEntry]
    selected_sources: list[CandidateSource] = field(default_factory=list)
    fetched_source_ids: list[str] = field(default_factory=list)
    fetch_failures: dict[str, int] = field(default_factory=dict)
    used_selection_fallback: bool = False

    def __iter__(self):
        """兼容仍只需要 `(fetched, evidence)` 的旧内部测试和调用点。"""
        yield self.fetched
        yield self.evidence


class Fetcher(Protocol):
    """安全抓取器的最小依赖协议，便于运行时实现和离线测试共享。"""

    def fetch(self, url: str, timeout_seconds: float, max_response_bytes: int):
        """抓取已通过 URL 安全校验的公开地址。"""


class EvidenceCollectionService:
    """DeepSearch 的内部证据基础设施。

    该类只执行单个研究节点所需的计划校验、公开检索、选源、受控抓取、quote 验证和覆盖复查。
    它不拥有循环、不生成最终研究结论，也不会写入 artifact；这些属于 ``deepsearch`` 的编排职责。
    """

    def __init__(
        self,
        *,
        search_provider: SearchProvider,
        fetcher: Fetcher,
        stage_runner: ResearchStageRunner,
        max_context_chars: int = 20_000,
        max_searches: int = 4,
        max_results_per_search: int = 10,
        max_fetches: int = 6,
        search_concurrency: int = 5,
        fetch_concurrency: int = 4,
    ) -> None:
        self._search_provider = search_provider
        self._fetcher = fetcher
        self._stage_runner = stage_runner
        self._max_context_chars = max_context_chars
        self._max_searches = max_searches
        self._max_results_per_search = max_results_per_search
        self._max_fetches = max_fetches
        self._search_concurrency = max(1, search_concurrency)
        self._fetch_concurrency = max(1, fetch_concurrency)

    def trace(self):
        """返回受控的阶段摘要，不返回 prompt、网页正文或模型原始输出。"""
        return self._stage_runner.trace()

    # 以下公开方法是 DeepSearch 的内部证据层接口。它们保持原有安全校验、预算和
    # quote 验证，但不持久化 manifest，也不将证据收集伪装成最终研究交付。
    def build_budget(self, request: ResearchRequest, defaults: tuple[int, int, int] | None = None) -> EffectiveBudget:
        """构建服务端收紧后的预算，Rich Tool 可按研究深度提供默认值。"""
        return self._budget(request, defaults=defaults)

    def build_brief(self, request: ResearchRequest, budget: EffectiveBudget) -> ResearchBrief:
        return self._build_brief(request, budget)

    def plan_research(
        self, request: ResearchRequest, brief: ResearchBrief, budget: EffectiveBudget,
        limitations: list[str], *, system_prompt: str, repair_prompt: str | None = None,
    ) -> ResearchPlan:
        return self._plan(
            request, brief, budget, limitations, system_prompt=system_prompt, repair_prompt=repair_prompt,
        )

    def search_sources(
        self,
        queries: list[PlannedQuery],
        budget: EffectiveBudget,
        limitations: list[str],
        *,
        before_side_effect: Callable[[], None] | None = None,
    ) -> list[CandidateSource]:
        return self._search(queries, budget, limitations, before_side_effect=before_side_effect)

    def collect_evidence(
        self, brief: ResearchBrief, plan: ResearchPlan, budget: EffectiveBudget,
        candidates: list[CandidateSource], fetched: list[FetchResult], limitations: list[str], *,
        selection_prompt: str, grounding_prompt: str, before_side_effect: Callable[[], None] | None = None,
        on_progress: Callable[[str, dict[str, object]], None] | None = None,
    ) -> EvidenceCollectionOutcome:
        return self._select_fetch_and_ground(
            brief, plan, budget, candidates, fetched, limitations,
            selection_prompt=selection_prompt, grounding_prompt=grounding_prompt, before_side_effect=before_side_effect,
            on_progress=on_progress,
        )

    def review_coverage(
        self, brief: ResearchBrief, plan: ResearchPlan, budget: EffectiveBudget,
        evidence: list[EvidenceEntry], limitations: list[str], *, system_prompt: str,
    ) -> SufficiencyReview | None:
        """只审查累计证据，不在证据层内私自发起下一轮搜索。"""
        # 零证据不是“无需 Coverage”的信号。它可能来自空搜索、模型空选源、抓取失败或
        # quote 无法定位；复查节点需要据此选择唯一有边际价值的补查，或给出具体结束原因。
        snapshot = _coverage_snapshot(brief.questions, evidence)
        try:
            review = self._stage_runner.run(
                stage="review",
                schema_name="SufficiencyReview.v2",
                model_type=SufficiencyReview,
                payload={
                    "researchBrief": brief.model_dump(by_alias=True),
                    "researchPlan": plan.model_dump(by_alias=True),
                    "evidence": [item.model_dump(by_alias=True) for item in evidence],
                    "coverageSnapshot": snapshot,
                    "remainingSearches": budget.remaining_searches,
                    "remainingFetches": budget.remaining_fetches,
                },
                input_count=len(evidence),
                system_prompt=system_prompt,
            )
        except ToolExecutionError as exc:
            if not _is_recoverable_llm_stage_failure(exc):
                raise
            # Coverage 无法安全地产生下一轮查询时，不能猜测 gap 或把当前材料丢给
            # 调用方重做。根据已验证 evidence 的逐题事实保守结束本轮研究。
            limitations.append("覆盖复查模型本轮未完成，已根据已核验证据生成确定性覆盖快照并停止补充检索。")
            logger.warning(
                "DeepSearch coverage review degraded to deterministic snapshot: errorCode=%s evidenceCount=%s",
                exc.error_code,
                len(evidence),
            )
            review = self._deterministic_review(snapshot)
        # Coverage 是模型的研究判断，但“某题是否实际拥有已核验证据”是 Python 可直接计算的事实。
        # 二者冲突时必须优先保留事实，避免总 evidence 数掩盖某个问题的零证据状态。
        review = self._normalize_review_against_evidence(review, brief.questions, evidence, limitations)
        # JSON schema 通过不代表这份复查可以安全驱动下一轮检索。DeepSearch
        # 会直接消费 review.action，因此这里必须把业务校验失败收敛为结束，
        # 不能把不完整的补搜建议继续交给迭代节点执行。
        is_valid = self._valid_review(review, len(brief.questions), budget, limitations)
        if not is_valid and review.action == "supplement_search":
            return review.model_copy(update={
                "action": "finish",
                "gaps": [],
                "stop_reason": "充分性复查未满足继续检索的安全条件，已保守结束研究。",
            })
        if review.action != "supplement_search":
            limitations.append(review.stop_reason)
        logger.info(
            "DeepSearch coverage reviewed: action=%s evidenceCount=%s covered=%s uncovered=%s gapCount=%s remainingSearches=%s remainingFetches=%s",
            review.action,
            len(evidence),
            sum(1 for item in review.coverage if item.status == CoverageStatus.COVERED),
            len(review.uncovered_question_indexes),
            len(review.gaps),
            budget.remaining_searches,
            budget.remaining_fetches,
        )
        return review

    def _budget(self, request: ResearchRequest, defaults: tuple[int, int, int] | None = None) -> EffectiveBudget:
        hard_searches = self._max_searches
        hard_results = self._max_results_per_search
        hard_fetches = self._max_fetches
        default_searches, default_results, default_fetches = defaults or (
            DEFAULT_MAX_SEARCHES,
            DEFAULT_MAX_RESULTS_PER_SEARCH,
            DEFAULT_MAX_FETCHES,
        )
        return EffectiveBudget(
            maxSearches=_clamp_budget(request.max_searches, default_searches, hard_searches, "maxSearches"),
            maxResultsPerSearch=_clamp_budget(request.max_results_per_search, default_results, hard_results, "maxResultsPerSearch"),
            maxFetches=_clamp_budget(request.max_fetches, default_fetches, hard_fetches, "maxFetches", allow_zero=True),
        )

    def _build_brief(self, request: ResearchRequest, budget: EffectiveBudget) -> ResearchBrief:
        """把外部请求编译为每个 LLM 节点共用的显式研究边界。

        未提供问题时生成明确标识的通用研究范围，避免模型或后续阅读者误以为该问题来自用户原话。
        """
        questions_from_user = bool(request.questions)
        questions = request.questions or [
            f"围绕“{request.topic}”收集定义、当前状态、关键机制与局限的可验证公开证据。"
        ]
        return ResearchBrief(
            topic=request.topic,
            questions=questions,
            questionsFromUser=questions_from_user,
            languageStrategy=request.language or "auto",
            preferredDomains=request.preferred_domains,
            budget=budget,
        )

    def _plan(
        self, request: ResearchRequest, brief: ResearchBrief, budget: EffectiveBudget,
        limitations: list[str], *, system_prompt: str, repair_prompt: str | None = None,
    ) -> ResearchPlan:
        """生成或编译可执行研究计划，并拒绝超预算、重复或无问题归属的查询。"""
        if request.queries:
            self._stage_runner.skip(stage="plan", reason="explicit_queries", input_count=len(request.queries))
            strategy = _generic_question_strategies(brief.questions)
            queries = [
                PlannedQuery(
                    query=query,
                    questionIndexes=list(range(len(brief.questions))),
                    researchDimension=ResearchDimension.DEFINITION,
                    # 显式查询是调用方的检索输入，不是对来源性质的断言。真正的来源用途由
                    # 后续选源节点基于候选内容判断，因此这里不能再给它绑定单一二手来源标签。
                    sourceIntent=SourceIntent.OFFICIAL_DOCUMENTATION,
                    purpose="执行调用方明确给出的查询，并从候选中收集与研究问题相关的公开证据。",
                )
                for query in request.queries[: budget.remaining_searches]
            ]
            return ResearchPlan(schemaVersion="ResearchPlan.v2", questionStrategies=strategy, queries=queries)

        plan: ResearchPlan | None = None
        try:
            plan = self._stage_runner.run(
                stage="plan",
                schema_name="ResearchPlan.v2",
                model_type=ResearchPlan,
                payload={"researchBrief": brief.model_dump(by_alias=True), "maxQueries": budget.remaining_searches},
                input_count=len(brief.questions),
                system_prompt=system_prompt,
            )
            return self._validated_plan(plan, brief, budget, limitations)
        except ToolExecutionError as exc:
            # Planner 的空 query、无效索引、策略缺失、维度不匹配、覆盖遗漏和 JSON/schema
            # 失败都属于 Rich Tool 内部恢复范围。先给模型一次明确修复机会；修复仍失败时，
            # 再用确定性计划保留每个用户问题的检索入口，而不是让 Java 重新调用同一工具。
            limitations.append("首次研究计划未满足可执行约束，正在执行一次受控计划压缩修复。")
            if repair_prompt:
                try:
                    repaired = self._stage_runner.run(
                        stage="plan",
                        schema_name="ResearchPlan.v2",
                        model_type=ResearchPlan,
                        payload={
                            "researchBrief": brief.model_dump(by_alias=True),
                            "maxQueries": budget.remaining_searches,
                            "previousPlan": plan.model_dump(by_alias=True) if plan is not None else None,
                            "planFailureCategory": exc.diagnostics.get("category", "invalid_plan"),
                            "missingQuestionIndexes": exc.diagnostics.get("missingQuestionIndexes", []),
                        },
                        input_count=len(brief.questions),
                        system_prompt=repair_prompt,
                    )
                    return self._validated_plan(repaired, brief, budget, limitations)
                except ToolExecutionError:
                    limitations.append("受控计划修复仍未生成合法查询，已改用保守检索计划。")
            else:
                limitations.append("未配置计划修复提示词，已改用保守检索计划。")
            return self._deterministic_plan(brief, budget)

    def _validated_plan(self, plan: ResearchPlan, brief: ResearchBrief, budget: EffectiveBudget, limitations: list[str]) -> ResearchPlan:
        question_count = len(brief.questions)
        strategies: dict[int, QuestionStrategy] = {}
        for strategy in plan.question_strategies:
            if not 0 <= strategy.question_index < question_count or strategy.question_index in strategies:
                limitations.append("模型计划包含越界或重复的问题策略，已忽略。")
                continue
            strategies[strategy.question_index] = strategy
        if len(strategies) != question_count:
            # 策略缺失是 Planner 输出缺陷，不是调用方问题。用保守策略补全后继续压缩计划，使每个问题仍具有检索入口。
            fallback = _generic_question_strategies(brief.questions)
            for item in fallback:
                strategies.setdefault(item.question_index, item)
            limitations.append("模型计划缺少部分问题策略，已由 DeepSearch 补齐保守策略并继续执行。")

        queries: list[PlannedQuery] = []
        seen: set[str] = set()
        for item in plan.queries:
            normalized = " ".join(item.query.split())
            if not normalized or normalized.casefold() in seen:
                limitations.append("模型计划包含空查询或重复查询，已忽略。")
                continue
            indexes = _valid_question_indexes(item.question_indexes, question_count)
            if len(indexes) != len(item.question_indexes):
                limitations.append("模型计划包含无效问题索引，已忽略该查询。")
                continue
            if any(item.research_dimension not in strategies[index].research_dimensions for index in indexes):
                limitations.append("查询研究维度未被对应问题策略允许，已忽略该查询。")
                continue
            queries.append(item.model_copy(update={"query": normalized, "question_indexes": indexes}))
            seen.add(normalized.casefold())
        if not queries:
            raise ToolExecutionError(
                "research_llm_response_invalid", "研究模型未产生可执行且符合策略的查询计划",
                {"category": "no_valid_queries"},
            )
        covered_question_indexes = {index for item in queries for index in item.question_indexes}
        missing_question_indexes = sorted(set(range(question_count)) - covered_question_indexes)
        if len(queries) > budget.remaining_searches or missing_question_indexes:
            # 超出模式预算或被过早截断而造成的覆盖缺失，必须由工具直接合并处理，而不得先向 LLM 索取一次修复后再把风险泄漏给 Java。
            limitations.append(
                f"模型计划已自动压缩为不超过 {budget.remaining_searches} 条查询，并保留全部研究问题的检索入口。"
            )
            return self._compressed_plan(brief, budget, list(strategies.values()), queries)
        return ResearchPlan(schemaVersion="ResearchPlan.v2", questionStrategies=list(strategies.values()), queries=queries)

    @staticmethod
    def _compressed_plan(
        brief: ResearchBrief,
        budget: EffectiveBudget,
        strategies: list[QuestionStrategy],
        planned_queries: list[PlannedQuery],
    ) -> ResearchPlan:
        """把所有问题编译为固定预算内的共享查询。

这里不依赖另一次 LLM 修复：每个分组的查询文本显式包含对应问题，而 `questionIndexes` 则是后续选源、证据映射和覆盖复查的权威关联。
        """
        query_count = max(1, min(budget.remaining_searches, len(brief.questions)))
        groups: list[list[int]] = [[] for _ in range(query_count)]
        for index in range(len(brief.questions)):
            groups[index % query_count].append(index)
        by_question: dict[int, PlannedQuery] = {}
        for item in planned_queries:
            for index in item.question_indexes:
                by_question.setdefault(index, item)
        strategy_by_question = {item.question_index: item for item in strategies}
        preferred = brief.preferred_domains[0] if brief.preferred_domains else ""
        queries: list[PlannedQuery] = []
        for group in groups:
            question_text = " ".join(brief.questions[index] for index in group)
            representative = next((by_question[index] for index in group if index in by_question), None)
            dimension = representative.research_dimension if representative else strategy_by_question[group[0]].research_dimensions[0]
            source_intent = representative.source_intent if representative else strategy_by_question[group[0]].preferred_evidence_types[0]
            query = " ".join(part for part in [brief.topic, question_text, preferred] if part).strip()
            queries.append(PlannedQuery(
                query=query[:240],
                questionIndexes=group,
                researchDimension=dimension,
                sourceIntent=source_intent,
                purpose="在固定研究模式预算内合并关联问题，确保每个问题都保留可执行的检索入口。",
            ))
        return ResearchPlan(schemaVersion="ResearchPlan.v2", questionStrategies=strategies, queries=queries)

    @staticmethod
    def _deterministic_plan(brief: ResearchBrief, budget: EffectiveBudget) -> ResearchPlan:
        """在模型计划不可用时编译最小、可执行且覆盖全部问题的检索计划。

        该兜底只构造查询入口和宽证据策略，不声明任何来源、结论或网页事实。预算不足时将相邻
        问题合并为同一查询，确保问题不会因为模型缺陷而失去检索机会。
        """
        strategies = _generic_question_strategies(brief.questions)
        available = max(1, budget.remaining_searches)
        groups: list[list[int]] = [[] for _ in range(min(available, len(brief.questions)))]
        for index in range(len(brief.questions)):
            groups[index % len(groups)].append(index)
        preferred = brief.preferred_domains[0] if brief.preferred_domains else ""
        queries: list[PlannedQuery] = []
        for group in groups:
            question_text = " ".join(brief.questions[index] for index in group)
            query = " ".join(part for part in [brief.topic, question_text, preferred] if part).strip()
            queries.append(PlannedQuery(
                query=query[:500],
                questionIndexes=group,
                researchDimension=ResearchDimension.DEFINITION,
                sourceIntent=SourceIntent.OFFICIAL_DOCUMENTATION,
                purpose="以保守检索入口覆盖关联研究问题；后续仅接受通过来源与 quote 校验的证据。",
            ))
        return ResearchPlan(schemaVersion="ResearchPlan.v2", questionStrategies=strategies, queries=queries)

    def _search(
        self,
        queries: list[PlannedQuery],
        budget: EffectiveBudget,
        limitations: list[str],
        *,
        before_side_effect: Callable[[], None] | None = None,
    ) -> list[CandidateSource]:
        """执行受控搜索；搜索提供方只产生命中线索，不能直接成为证据事实。"""
        sources_by_url: dict[str, CandidateSource] = {}
        executable = queries[:budget.remaining_searches]
        if len(executable) < len(queries):
            limitations.append("搜索预算已耗尽，未执行剩余计划查询。")
        if not executable:
            return []
        logger.info(
            "DeepSearch search batch started: queryCount=%s queryConcurrency=%s resultsPerQuery=%s remainingSearchesBefore=%s queryPreviews=%s",
            len(executable),
            min(self._search_concurrency, len(executable)),
            budget.max_results_per_search,
            budget.remaining_searches,
            [_query_preview(item.query) for item in executable],
        )
        # 在提交 worker 前一次性预留预算。这样无论请求完成顺序如何，都不会出现并发超发。
        for _ in executable:
            _check_before_side_effect(before_side_effect)
            budget.searches_executed += 1
        indexed_hits: dict[int, list] = {}
        provider_failures_by_query: dict[int, list[str]] = {}

        def search_one(planned: PlannedQuery) -> tuple[list, list[str]]:
            hits = self._search_provider.search(planned.query, budget.max_results_per_search)
            # SearchProviderSet 使用线程局部诊断；必须在同一个 query worker 中读取，
            # 才不会把并发 query 的 Provider 失败归因到错误的查询上。
            return hits, list(getattr(self._search_provider, "last_failures", []))

        with ThreadPoolExecutor(
            max_workers=min(self._search_concurrency, len(executable)), thread_name_prefix="deepsearch-query"
        ) as executor:
            futures = {
                executor.submit(search_one, planned): index
                for index, planned in enumerate(executable)
            }
            for future in as_completed(futures):
                index = futures[future]
                try:
                    hits, provider_failures = future.result()
                    indexed_hits[index] = hits
                    provider_failures_by_query[index] = provider_failures
                    logger.info(
                        "DeepSearch query search completed: queryIndex=%s queryPreview=%s hitCount=%s providerFailures=%s",
                        index,
                        _query_preview(executable[index].query),
                        len(hits),
                        provider_failures,
                    )
                except ToolExecutionError as exc:
                    limitations.append(f"查询“{executable[index].query}”失败：{exc.error_message}")
                    logger.warning(
                        "DeepSearch query search failed: queryIndex=%s queryPreview=%s errorCode=%s messageLength=%s",
                        index,
                        _query_preview(executable[index].query),
                        exc.error_code,
                        len(exc.error_message),
                    )
        for index, provider_failures in provider_failures_by_query.items():
            if provider_failures:
                limitations.extend(
                    f"查询“{executable[index].query}”的部分搜索上游不可用：{failure}"
                    for failure in provider_failures
                )
        # 聚合和 sourceId 生成必须按计划顺序进行，不能受网络返回先后影响。
        for index, planned_query in enumerate(executable):
            hits = indexed_hits.get(index, [])
            for hit in hits:
                url = normalize_public_http_url(hit.url)
                if not url:
                    continue
                existing = sources_by_url.get(url)
                if existing:
                    existing.query_indexes = _unique_indexes(existing.query_indexes + planned_query.question_indexes)
                    existing.provider_names = _unique(existing.provider_names + list(getattr(hit, "provider_names", ()) or (hit.provider,)))
                    continue
                source_id = "src_" + hashlib.sha256(url.encode("utf-8")).hexdigest()[:16]
                sources_by_url[url] = CandidateSource(
                    sourceId=source_id,
                    title=hit.title,
                    url=url,
                    domain=hit.domain,
                    snippet=hit.snippet,
                    provider=hit.provider,
                    providerNames=list(getattr(hit, "provider_names", ()) or (hit.provider,)),
                    rank=hit.rank,
                    publishedAt=hit.published_at,
                    queryIndexes=planned_query.question_indexes,
                )
        candidates = list(sources_by_url.values())
        logger.info(
            "DeepSearch search batch completed: executedQueries=%s distinctCandidates=%s searchesExecuted=%s remainingSearches=%s",
            len(executable),
            len(candidates),
            budget.searches_executed,
            budget.remaining_searches,
        )
        return candidates

    def _select_fetch_and_ground(
        self,
        brief: ResearchBrief,
        plan: ResearchPlan,
        budget: EffectiveBudget,
        candidates: list[CandidateSource],
        fetched: list[FetchResult],
        limitations: list[str],
        *,
        selection_prompt: str,
        grounding_prompt: str,
        before_side_effect: Callable[[], None] | None = None,
        on_progress: Callable[[str, dict[str, object]], None] | None = None,
    ) -> EvidenceCollectionOutcome:
        """按计划选择互补来源、抓取正文，并只接受可在正文中定位的局部证据。"""
        selectable = [source for source in candidates if source.status == SourceStatus.CANDIDATE]
        if not selectable or not budget.remaining_fetches:
            return EvidenceCollectionOutcome(fetched=fetched, evidence=[])
        _check_before_side_effect(before_side_effect)
        selection: SourceSelection | None = None
        used_selection_fallback = False
        try:
            selection = self._stage_runner.run(
                stage="select",
                schema_name=SOURCE_SELECTION_VERSION,
                model_type=SourceSelection,
                payload={
                    "researchBrief": brief.model_dump(by_alias=True),
                    "researchPlan": plan.model_dump(by_alias=True),
                    "maxSelections": budget.remaining_fetches,
                    "candidates": [_candidate_for_model(source) for source in selectable],
                },
                input_count=len(selectable),
                system_prompt=selection_prompt,
            )
            selected = self._validated_selection(selection, selectable, brief, plan, budget, limitations)
        except ToolExecutionError as exc:
            if not _is_recoverable_llm_stage_failure(exc):
                raise
            # 候选已经由搜索阶段取得，选源 LLM 的暂时不可用不应把整次研究变为失败。
            # 后备选择仍服从域名、预算、URL 去重、正文抓取与 quote 验证的全部硬边界。
            selected = self._fallback_selection(selectable, budget.remaining_fetches, brief.preferred_domains)
            used_selection_fallback = bool(selected)
            if selected:
                limitations.append("来源选择模型本轮未完成，已使用受控后备抓取以避免已有候选断链。")
            logger.warning(
                "DeepSearch source selection degraded to controlled fallback: errorCode=%s candidates=%s selected=%s",
                exc.error_code,
                len(selectable),
                len(selected),
            )
        # 空选源不是可靠的“无需抓取”结论。候选集已经由搜索阶段取得，选择节点只是
        # 抓取优先级建议；只要候选仍在，便应交由受控后备选择继续正文验证。
        if selection is not None and not selected and selectable and budget.remaining_fetches:
            # 空 selectedSources 本身不是可靠的“无需抓取”结论。只在候选确实存在时按稳定
            # 启发式抓取有限后备来源，仍必须经过正文和 quote 验证，绝不会直接变成证据。
            selected = self._fallback_selection(selectable, budget.remaining_fetches, brief.preferred_domains)
            used_selection_fallback = bool(selected)
            if selected:
                limitations.append("来源选择未形成可抓取候选，已使用受控后备抓取以避免已有搜索结果断链。")
        if not selected:
            self._stage_runner.skip(stage="ground", reason="no_selected_sources")
            logger.warning(
                "DeepSearch source selection produced no fetchable source: candidates=%s modelProposals=%s remainingFetches=%s",
                len(selectable),
                len(selection.selected_sources) if selection is not None else 0,
                budget.remaining_fetches,
            )
            _notify_progress(on_progress, "source_selection_completed", {"selectedCount": 0, "usedFallback": used_selection_fallback})
            return EvidenceCollectionOutcome(fetched=fetched, evidence=[])

        logger.info(
            "DeepSearch source selection completed: candidates=%s modelProposals=%s selected=%s fallback=%s",
            len(selectable),
            len(selection.selected_sources) if selection is not None else 0,
            len(selected),
            used_selection_fallback,
        )
        for source in selected:
            source.status = SourceStatus.SELECTED
        _notify_progress(on_progress, "source_selection_completed", {
            "selectedCount": len(selected),
            "usedFallback": used_selection_fallback,
            "selectedSources": selected,
        })
        _notify_progress(on_progress, "fetch_started", {"selectedCount": len(selected)})

        for source in selected:
            _check_before_side_effect(before_side_effect)
            budget.fetches_attempted += 1
        logger.info(
            "DeepSearch fetch batch started: selected=%s fetchConcurrency=%s remainingFetchesAfterReservation=%s",
            len(selected),
            min(self._fetch_concurrency, len(selected)),
            budget.remaining_fetches,
        )
        fetched_by_id: dict[str, FetchResult] = {}
        failures: dict[str, int] = {}
        with ThreadPoolExecutor(
            max_workers=min(self._fetch_concurrency, len(selected)), thread_name_prefix="deepsearch-fetch"
        ) as executor:
            futures = {executor.submit(self._fetch, source): source for source in selected}
            for future in as_completed(futures):
                source = futures[future]
                try:
                    result = future.result()
                    fetched_by_id[source.source_id] = result
                except ToolExecutionError as exc:
                    source.status = SourceStatus.FETCH_FAILED
                    source.fetch_error_code = exc.error_code
                    source.fetch_error_message = exc.error_message
                    failures[exc.error_code] = failures.get(exc.error_code, 0) + 1
                    limitations.append(f"来源“{source.title}”无法抓取：{exc.error_message}")
                    logger.warning(
                        "DeepSearch source fetch failed: sourceId=%s domain=%s errorCode=%s messageLength=%s",
                        source.source_id,
                        source.domain,
                        exc.error_code,
                        len(exc.error_message),
                    )
        for source in selected:
            result = fetched_by_id.get(source.source_id)
            if result:
                source.status = SourceStatus.FETCHED
                fetched.append(result)
        _notify_progress(on_progress, "fetch_completed", {
            "selectedCount": len(selected),
            "fetchedCount": len(fetched_by_id),
            "failureCounts": failures,
            "selectedSources": selected,
            "fetchedResults": list(fetched_by_id.values()),
        })
        logger.info(
            "DeepSearch fetch batch completed: selected=%s fetched=%s failureCounts=%s",
            len(selected),
            len(fetched_by_id),
            failures,
        )
        selected_ids = {source.source_id for source in selected}
        successful = [item for item in fetched if item.source_id in selected_ids]
        if not successful:
            fallback_candidates = [
                source for source in selectable
                if source.source_id not in selected_ids and source.rejection_reason is None
            ]
            fallback_selected = self._fallback_selection(
                fallback_candidates, budget.remaining_fetches, brief.preferred_domains
            )
            if fallback_selected:
                # 只在主选来源全部抓取失败时介入，避免确定性的单点网络失败截断整轮研究。
                used_selection_fallback = True
                limitations.append("主选来源均未能抓取，已在同批合法候选中执行受控候补抓取。")
                _notify_progress(on_progress, "fetch_started", {
                    "selectedCount": len(fallback_selected),
                    "fallbackReason": "primary_fetches_failed",
                })
                fallback_results, fallback_failures = self._fetch_fallback_sources(
                    fallback_selected, budget, limitations, before_side_effect=before_side_effect
                )
                for error_code, count in fallback_failures.items():
                    failures[error_code] = failures.get(error_code, 0) + count
                selected.extend(fallback_selected)
                for source in fallback_selected:
                    result = fallback_results.get(source.source_id)
                    if result:
                        source.status = SourceStatus.FETCHED
                        fetched.append(result)
                _notify_progress(on_progress, "fetch_completed", {
                    "selectedCount": len(fallback_selected),
                    "fetchedCount": len(fallback_results),
                    "failureCounts": fallback_failures,
                    "fallbackReason": "primary_fetches_failed",
                    "selectedSources": fallback_selected,
                    "fetchedResults": list(fallback_results.values()),
                })
                selected_ids = {source.source_id for source in selected}
                successful = [item for item in fetched if item.source_id in selected_ids]
        if not successful:
            self._stage_runner.skip(stage="ground", reason="no_fetched_sources")
            _notify_progress(on_progress, "evidence_verified", {
                "newEvidenceCount": 0,
                "evidenceCount": 0,
                "evidenceEntries": [],
            })
            return EvidenceCollectionOutcome(
                fetched=fetched, evidence=[], selected_sources=selected,
                fetch_failures=failures, used_selection_fallback=used_selection_fallback,
            )
        _check_before_side_effect(before_side_effect)
        try:
            mapping = self._stage_runner.run(
                stage="ground",
                schema_name="EvidenceMapping.v2",
                model_type=EvidenceMapping,
                payload={
                    "researchBrief": brief.model_dump(by_alias=True),
                    "researchPlan": plan.model_dump(by_alias=True),
                    "selectedSourceStrategies": [_selected_strategy_for_model(source) for source in selected],
                    "sourceContextBudgetChars": self._max_context_chars,
                    "sources": _fetched_for_model_batch(successful, self._max_context_chars),
                },
                input_count=len(successful),
                system_prompt=grounding_prompt,
            )
        except ToolExecutionError as exc:
            if not _is_recoverable_llm_stage_failure(exc):
                raise
            # 已抓取正文不是已验证证据，不能凭它们推断 claim 或 quote。保留抓取事实并
            # 以零新增 evidence 继续到 Coverage，让最终 artifact 诚实说明该限制。
            limitations.append("证据归因模型本轮未完成，已保留已抓取来源，但未将其视为可引用证据。")
            logger.warning(
                "DeepSearch grounding degraded without synthetic evidence: errorCode=%s fetchedSources=%s",
                exc.error_code,
                len(successful),
            )
            _notify_progress(on_progress, "evidence_verified", {
                "newEvidenceCount": 0,
                "evidenceCount": 0,
                "evidenceEntries": [],
            })
            return EvidenceCollectionOutcome(
                fetched=fetched,
                evidence=[],
                selected_sources=selected,
                fetched_source_ids=[item.source_id for item in successful],
                fetch_failures=failures,
                used_selection_fallback=used_selection_fallback,
            )
        evidence = self._verified_evidence(mapping, successful, plan, limitations)
        _notify_progress(on_progress, "evidence_verified", {
            "newEvidenceCount": len(evidence),
            "evidenceCount": len(evidence),
            "evidenceEntries": evidence,
        })
        return EvidenceCollectionOutcome(
            fetched=fetched,
            evidence=evidence,
            selected_sources=selected,
            fetched_source_ids=[item.source_id for item in successful],
            fetch_failures=failures,
            used_selection_fallback=used_selection_fallback,
        )

    @staticmethod
    def _normalize_review_against_evidence(
        review: SufficiencyReview,
        questions: list[str],
        evidence: list[EvidenceEntry],
        limitations: list[str],
    ) -> SufficiencyReview:
        """用逐题 verified evidence 事实修正不安全的“已覆盖”声明。

        该步骤不自行把有一条 evidence 的问题升级为 covered，仍由 Coverage 节点判断质量、
        冲突和缺失类型；它只阻止零 evidence 的问题被错误描述为已经覆盖。
        """
        evidence_counts = {
            item["questionIndex"]: item["evidenceCount"]
            for item in _coverage_snapshot(questions, evidence)
        }
        zero_evidence_indexes = {
            index for index, count in evidence_counts.items() if count == 0
        }
        coverage_by_index = {item.question_index: item for item in review.coverage}
        normalized_coverage = []
        corrected_indexes: list[int] = []
        missing_coverage_indexes: list[int] = []
        for question_index in range(len(questions)):
            item = coverage_by_index.get(question_index)
            if item is None:
                # 缺少某题 Coverage 条目不应被解释为模型默认认为“已覆盖”。补齐明确的缺失事实，
                # 让后续是否继续检索、最终状态和历史回放都看到同一份完整问题集合。
                missing_coverage_indexes.append(question_index)
                normalized_coverage.append(QuestionCoverage(
                    questionIndex=question_index,
                    status=CoverageStatus.MISSING,
                    supportedEvidenceTypes=[],
                    missingEvidenceTypes=[],
                    freshnessConcern=False,
                    conflictStatus="none",
                    rationale="Coverage 复查未返回该研究问题的判断，Python 按未覆盖处理。",
                ))
                continue
            if item.question_index in zero_evidence_indexes and item.status == CoverageStatus.COVERED:
                corrected_indexes.append(item.question_index)
                normalized_coverage.append(item.model_copy(update={
                    "status": CoverageStatus.MISSING,
                    "supported_evidence_types": [],
                    "rationale": "该问题当前没有任何通过 quote 定位验证的 evidence，不能标记为 covered。",
                }))
            else:
                normalized_coverage.append(item)
        uncovered = sorted(
            set(review.uncovered_question_indexes) | zero_evidence_indexes | set(missing_coverage_indexes)
        )
        if corrected_indexes:
            limitations.append(
                "Coverage 复查曾将零已核验证据的问题标记为 covered，Python 已按逐题证据事实降级。"
            )
        if missing_coverage_indexes:
            limitations.append("Coverage 复查遗漏了部分研究问题，Python 已按逐题事实补为未覆盖。")
        return review.model_copy(update={
            "coverage": normalized_coverage,
            "uncovered_question_indexes": uncovered,
        })

    def _valid_review(self, review: SufficiencyReview, question_count: int, budget: EffectiveBudget, limitations: list[str]) -> bool:
        indexes = [item.question_index for item in review.coverage]
        if sorted(indexes) != list(range(question_count)):
            limitations.append("充分性复查未提供每个问题恰好一条覆盖判断，已停止补充搜索。")
            return False
        uncovered = _valid_question_indexes(review.uncovered_question_indexes, question_count)
        if len(uncovered) != len(review.uncovered_question_indexes):
            limitations.append("充分性复查包含无效问题索引，已停止补充搜索。")
            return False
        if review.action != "supplement_search":
            return True
        meaningful = {CoverageStatus.MISSING, CoverageStatus.PARTIAL, CoverageStatus.CONFLICTING}
        coverage_by_index = {item.question_index: item for item in review.coverage}
        # 预算耗尽不是 review 的结构性无效：迭代节点需要先判断查询是否
        # 重复，再给出 budget_exhausted。这里提前拒绝会丢失更准确的停止原因。
        gaps = review.gaps
        gap_ids = [gap.gap_id for gap in gaps]
        if not uncovered or not gaps or len(gap_ids) != len(set(gap_ids)):
            limitations.append("补充搜索缺少稳定且明确的覆盖缺口，已按保守策略停止。")
            return False
        if not any(coverage_by_index[index].status in meaningful for index in uncovered):
            limitations.append("补充搜索未指向明确的覆盖缺口，已按保守策略停止。")
            return False
        if any(
            gap.question_index not in uncovered
            or coverage_by_index[gap.question_index].status not in meaningful
            or not gap.followup_query_rationale.strip()
            for gap in gaps
        ):
            limitations.append("补充搜索的 gapId 与未覆盖问题或查询理由不一致，已按保守策略停止。")
            return False
        return True

    @staticmethod
    def _deterministic_review(snapshot: list[dict]) -> SufficiencyReview:
        """在 review LLM 不可用时，以可计算的证据事实结束，而不虚构补查查询。"""
        coverage = []
        uncovered = []
        for item in snapshot:
            question_index = int(item["questionIndex"])
            evidence_count = int(item["evidenceCount"])
            status = CoverageStatus.PARTIAL if evidence_count else CoverageStatus.MISSING
            coverage.append(QuestionCoverage(
                questionIndex=question_index,
                status=status,
                supportedEvidenceTypes=list(item["evidenceTypes"])[:6],
                missingEvidenceTypes=[],
                freshnessConcern=False,
                conflictStatus="unresolved" if item["hasContradiction"] else "none",
                rationale=(
                    "覆盖复查模型未完成；该问题已有可定位证据，但无法自动判断是否达到完整覆盖。"
                    if evidence_count
                    else "覆盖复查模型未完成；该问题没有已核验证据。"
                ),
            ))
            uncovered.append(question_index)
        return SufficiencyReview(
            schemaVersion="SufficiencyReview.v2",
            coverage=coverage,
            action="finish",
            uncoveredQuestionIndexes=uncovered,
            gaps=[],
            stopReason="覆盖复查模型未完成，已依据已核验证据的逐题快照保守结束研究。",
        )

    def _validated_selection(
        self,
        selection: SourceSelection,
        candidates: list[CandidateSource],
        brief: ResearchBrief,
        plan: ResearchPlan,
        budget: EffectiveBudget,
        limitations: list[str],
    ) -> list[CandidateSource]:
        """将模型的抓取优先级建议收紧到可由 Python 验证的运行边界内。"""
        by_id = {source.source_id: source for source in candidates}
        result: list[CandidateSource] = []
        rejection_counts = {
            "outside_candidate": 0,
            "duplicate": 0,
            "invalid_question_scope": 0,
            "budget_exhausted": 0,
        }
        for proposal in selection.selected_sources:
            source = by_id.get(proposal.source_id)
            if source is None:
                rejection_counts["outside_candidate"] += 1
                limitations.append("模型选择了候选集之外或重复的 sourceId，已拒绝。")
                continue
            if source in result:
                source.rejection_reason = "duplicate"
                rejection_counts["duplicate"] += 1
                limitations.append("模型选择了候选集之外或重复的 sourceId，已拒绝。")
                continue
            if len(result) >= budget.remaining_fetches:
                source.rejection_reason = "budget_exhausted"
                rejection_counts["budget_exhausted"] += 1
                continue
            indexes = _valid_question_indexes(proposal.question_indexes, len(brief.questions))
            if len(indexes) != len(proposal.question_indexes):
                source.rejection_reason = "invalid_question_scope"
                rejection_counts["invalid_question_scope"] += 1
                limitations.append("模型选源包含无效问题索引，已拒绝该来源。")
                continue
            # 候选来源只由关联问题的计划查询获得；不允许模型把它任意改写成其他问题的证据。
            candidate_indexes = _valid_question_indexes(source.query_indexes, len(brief.questions))
            normalized_indexes = [index for index in indexes if index in candidate_indexes]
            if not normalized_indexes:
                source.rejection_reason = "invalid_question_scope"
                rejection_counts["invalid_question_scope"] += 1
                limitations.append("模型选源没有保留候选来源真实关联的研究问题，已拒绝该来源。")
                continue
            if len(normalized_indexes) != len(indexes):
                # 模型常把一页官方文档泛化为多个题目的证据。这里不能照单全收，也不应
                # 因为其中一部分越界就丢掉一个仍能支持原始 query 问题的合法候选。
                limitations.append("模型选源扩大了候选来源的问题覆盖范围，已按候选的真实问题归属收缩。")
                indexes = normalized_indexes
            # 域名多样性是选源模型的软排序信号，不能覆盖候选集、问题范围、来源类型、
            # URL 去重和抓取预算这些硬边界。计划中的来源类型与偏好域名都只用于
            # 搜索和排序，不能把模型的语义标签变成抓取前的事实门槛。官方文档常把端点、参数和响应
            # schema 分散在同一域的不同页面中，不能仅因同域而丢弃互补页面。
            source.selection_reason = proposal.reason
            source.query_indexes = indexes
            source.coverage_role = proposal.coverage_role
            source.diversity_contribution = proposal.diversity_contribution
            result.append(source)
        selected_ids = {item.source_id for item in result}
        for source in candidates:
            if source.source_id not in selected_ids and source.status == SourceStatus.CANDIDATE and not source.rejection_reason:
                source.status = SourceStatus.NOT_SELECTED
        logger.info(
            "DeepSearch source selection validated: candidates=%s modelProposals=%s accepted=%s rejectionCounts=%s",
            len(candidates),
            len(selection.selected_sources),
            len(result),
            rejection_counts,
        )
        return result

    @staticmethod
    def _fallback_selection(
        candidates: list[CandidateSource], remaining_fetches: int, preferred_domains: list[str]
    ) -> list[CandidateSource]:
        """在选源结果不可用时做稳定候补排序，偏好域名只提高优先级而不构成白名单。"""
        selected: list[CandidateSource] = []
        seen_domains: set[str] = set()
        seen_urls: set[str] = set()
        ordered = sorted(
            candidates,
            key=lambda item: (
                not _matches_preferred_domain(item.domain, preferred_domains),
                item.rank,
                -len(item.snippet),
                item.url,
            ),
        )

        def accept(source: CandidateSource, contribution: str) -> None:
            source.status = SourceStatus.CANDIDATE
            source.selection_reason = "controlled_selection_fallback"
            source.diversity_contribution = contribution
            selected.append(source)
            seen_domains.add(source.domain)
            seen_urls.add(source.url)

        # 第一阶段优先每个域的一页，保留跨域覆盖机会；它只是后备策略的排序，不是
        # 同域页面的硬性排除条件。
        for source in ordered:
            if len(selected) >= remaining_fetches:
                break
            if source.domain in seen_domains or source.url in seen_urls:
                continue
            accept(source, "选源未形成可抓取结果时优先保留跨域候选，供后续正文和 quote 验证。")

        # 第二阶段用同域但不同 URL 的页面补足剩余抓取预算。preferredDomains 仅影响排序，
        # URL 去重和全部后续 quote 验证仍是硬约束，后备选择绝不会直接成为 evidence。
        for source in ordered:
            if len(selected) >= remaining_fetches:
                break
            if source.url in seen_urls:
                continue
            accept(source, "选源未形成可抓取结果时使用同域互补页面补足抓取预算，供后续正文和 quote 验证。")
        return selected

    def _fetch_fallback_sources(
        self,
        sources: list[CandidateSource],
        budget: EffectiveBudget,
        limitations: list[str],
        *,
        before_side_effect: Callable[[], None] | None = None,
    ) -> tuple[dict[str, FetchResult], dict[str, int]]:
        """执行主选全失败后的候补抓取，沿用相同预算、并发和失败记录规则。"""
        for source in sources:
            _check_before_side_effect(before_side_effect)
            budget.fetches_attempted += 1
            source.status = SourceStatus.SELECTED
        logger.info(
            "DeepSearch fallback fetch batch started: selected=%s fetchConcurrency=%s remainingFetchesAfterReservation=%s",
            len(sources),
            min(self._fetch_concurrency, len(sources)),
            budget.remaining_fetches,
        )
        fetched_by_id: dict[str, FetchResult] = {}
        failures: dict[str, int] = {}
        with ThreadPoolExecutor(
            max_workers=min(self._fetch_concurrency, len(sources)), thread_name_prefix="deepsearch-fallback-fetch"
        ) as executor:
            futures = {executor.submit(self._fetch, source): source for source in sources}
            for future in as_completed(futures):
                source = futures[future]
                try:
                    fetched_by_id[source.source_id] = future.result()
                except ToolExecutionError as exc:
                    source.status = SourceStatus.FETCH_FAILED
                    source.fetch_error_code = exc.error_code
                    source.fetch_error_message = exc.error_message
                    failures[exc.error_code] = failures.get(exc.error_code, 0) + 1
                    limitations.append(f"候补来源“{source.title}”无法抓取：{exc.error_message}")
                    logger.warning(
                        "DeepSearch fallback source fetch failed: sourceId=%s domain=%s errorCode=%s messageLength=%s",
                        source.source_id,
                        source.domain,
                        exc.error_code,
                        len(exc.error_message),
                    )
        logger.info(
            "DeepSearch fallback fetch batch completed: selected=%s fetched=%s failureCounts=%s",
            len(sources),
            len(fetched_by_id),
            failures,
        )
        return fetched_by_id, failures

    def _fetch(self, source: CandidateSource) -> FetchResult:
        max_response_bytes = _env_int("WEB_FETCH_MAX_RESPONSE_BYTES", DEFAULT_MAX_RESPONSE_BYTES, 1, 10 * 1024 * 1024)
        max_content_chars = _env_int("WEB_FETCH_MAX_CONTENT_CHARS", DEFAULT_MAX_FETCH_CONTENT_CHARS, 1, 100_000)
        response = self._fetcher.fetch(source.url, DEFAULT_FETCH_TIMEOUT_SECONDS, max_response_bytes)
        raw_text = response.content.decode("utf-8", errors="replace")
        title, content, _ = WebFetchTool._extract_content(raw_text, response.content_type, response.final_url)
        bounded = content[:max_content_chars]
        return FetchResult(
            sourceId=source.source_id,
            finalUrl=response.final_url,
            title=title or source.title,
            content=bounded,
            contentType=response.content_type,
            truncated=len(content) > max_content_chars,
            contentHash=hashlib.sha256(bounded.encode("utf-8")).hexdigest(),
        )

    def _verified_evidence(
        self, mapping: EvidenceMapping, fetched: list[FetchResult], plan: ResearchPlan, limitations: list[str]
    ) -> list[EvidenceEntry]:
        """验证引用定位、问题/维度归属并去重，避免 LLM 产生不可追溯的 evidence。"""
        by_source = {item.source_id: item for item in fetched}
        allowed_dimensions = {strategy.question_index: set(strategy.research_dimensions) for strategy in plan.question_strategies}
        result: list[EvidenceEntry] = []
        fingerprints: set[str] = set()
        rejection_counts = {"quote_not_locatable": 0, "plan_mismatch": 0, "duplicate": 0}
        for proposed in mapping.evidence:
            content = by_source.get(proposed.source_id)
            quote = " ".join(proposed.quote.split())
            indexes = _valid_question_indexes(proposed.question_indexes, len(plan.question_strategies))
            if content is None or not quote or _normalize_for_match(quote) not in _normalize_for_match(content.content):
                limitations.append(f"来源 {proposed.source_id} 的模型摘录无法在抓取正文中定位，已舍弃。")
                rejection_counts["quote_not_locatable"] += 1
                continue
            if len(indexes) != len(proposed.question_indexes) or any(proposed.research_dimension not in allowed_dimensions[index] for index in indexes):
                limitations.append("模型证据的研究维度或问题归属不符合计划，已舍弃。")
                rejection_counts["plan_mismatch"] += 1
                continue
            fingerprint = "|".join([proposed.source_id, _normalize_for_match(quote), ",".join(map(str, indexes)), proposed.research_dimension.value])
            if fingerprint in fingerprints:
                limitations.append("模型输出了重复证据，已舍弃重复项。")
                rejection_counts["duplicate"] += 1
                continue
            fingerprints.add(fingerprint)
            evidence_id = "evd_" + hashlib.sha256(fingerprint.encode("utf-8")).hexdigest()[:16]
            result.append(EvidenceEntry(
                evidenceId=evidence_id,
                sourceId=proposed.source_id,
                questionIndexes=indexes,
                researchDimension=proposed.research_dimension,
                claim=proposed.claim,
                claimQualifier=proposed.claim_qualifier,
                quote=quote,
                evidenceType=proposed.evidence_type,
                relation=proposed.relation,
                note=proposed.note,
                quoteVerified=True,
            ))
        logger.info(
            "DeepSearch evidence verification completed: proposed=%s verified=%s rejectionCounts=%s",
            len(mapping.evidence),
            len(result),
            rejection_counts,
        )
        return result

def _generic_question_strategies(questions: list[str]) -> list[QuestionStrategy]:
    """为显式查询建立完整的宽策略，而不把用户输入误当成某一种来源结论。

    显式查询跳过的是“让 Planner 改写查询”，不是来源策略本身。来源策略用于指导检索
    与后续覆盖判断，不能在 SourceSelection 阶段把博客、标准或机构材料提前拒绝，
    否则会造成表面上搜索成功、实际上零抓取的断链。
    """
    return [QuestionStrategy(
        questionIndex=index,
        informationNeed=question,
        researchDimensions=[ResearchDimension.DEFINITION, ResearchDimension.MECHANISM, ResearchDimension.RISK_LIMITATION],
        preferredEvidenceTypes=list(SourceIntent),
        freshnessNeed="unspecified",
    ) for index, question in enumerate(questions)]


def _notify_progress(callback: Callable[[str, dict[str, object]], None] | None, phase: str, data: dict[str, object]) -> None:
    """把证据层真实完成的动作交给编排层投影；证据层本身不拥有 SSE 协议。"""
    if callback is not None:
        callback(phase, data)


def _query_preview(query: str, limit: int = 120) -> str:
    """只记录用于本地诊断的短查询预览，避免日志保存完整用户输入。"""
    normalized = " ".join(query.split())
    return normalized[:limit] + ("..." if len(normalized) > limit else "")


def _coverage_snapshot(questions: list[str], evidence: list[EvidenceEntry]) -> list[dict]:
    """由 Python 先计算事实快照，防止 review 仅凭整体印象臆测覆盖状态。"""
    result: list[dict] = []
    for index, question in enumerate(questions):
        related = [item for item in evidence if index in item.question_indexes]
        relations = {item.relation for item in related}
        result.append({
            "questionIndex": index,
            "question": question,
            "evidenceCount": len(related),
            "evidenceTypes": _unique([item.evidence_type for item in related]),
            "dimensions": _unique([item.research_dimension.value for item in related]),
            "hasContradiction": "contradicts" in relations,
        })
    return result


def _clamp_budget(requested: int | None, default: int, maximum: int, name: str, *, allow_zero: bool = False) -> int:
    depth_default = min(default, maximum)
    if requested is None:
        return depth_default
    minimum = 0 if allow_zero else 1
    if requested < minimum:
        raise ToolExecutionError("research_request_invalid", f"{name} 不能小于 {minimum}")
    # researchDepth 是产品语义的最终上限；运行时 maximum 只负责兜底，调用方只能
    # 传入更小值收紧本次研究，不能把 quick 静默放大成 standard/deep 的预算。
    return min(requested, depth_default)


def _env_int(name: str, default: int, minimum: int, maximum: int) -> int:
    try:
        value = int(os.getenv(name, str(default)))
    except ValueError as exc:
        raise ToolExecutionError("research_request_invalid", f"{name} 必须是整数") from exc
    if not minimum <= value <= maximum:
        raise ToolExecutionError("research_request_invalid", f"{name} 必须在 {minimum} 到 {maximum} 之间")
    return value


def _candidate_for_model(source: CandidateSource) -> dict:
    return {
        "sourceId": source.source_id,
        "title": source.title,
        "url": source.url,
        "domain": source.domain,
        "snippet": source.snippet[:500],
        "provider": source.provider,
        "rank": source.rank,
        "publishedAt": source.published_at,
        "questionIndexes": source.query_indexes,
        "untrustedSource": True,
    }


def _selected_strategy_for_model(source: CandidateSource) -> dict:
    return {
        "sourceId": source.source_id,
        "questionIndexes": source.query_indexes,
        "coverageRole": source.coverage_role.value if source.coverage_role else None,
        "selectionReason": source.selection_reason,
        "diversityContribution": source.diversity_contribution,
    }


def _fetched_for_model(item: FetchResult, content_chars: int) -> dict:
    return {
        "sourceId": item.source_id,
        "title": item.title,
        "url": item.final_url,
        "content": item.content[:max(0, content_chars)],
        "contentTruncated": item.truncated or len(item.content) > max(0, content_chars),
        "untrustedSource": True,
    }


def _fetched_for_model_batch(items: list[FetchResult], max_context_chars: int) -> list[dict]:
    """一次 ground 调用共享正文预算，避免前几个网页无限挤占模型可见上下文。"""
    if not items or max_context_chars <= 0:
        return []
    metadata_reserve = min(400 * len(items), max_context_chars // 2)
    remaining_content = max(0, max_context_chars - metadata_reserve)
    result: list[dict] = []
    for index, item in enumerate(items):
        allocation = remaining_content // (len(items) - index)
        result.append(_fetched_for_model(item, allocation))
        remaining_content -= allocation
    return result


def _matches_preferred_domain(domain: str, preferred: list[str]) -> bool:
    return any(domain == item or domain.endswith(f".{item}") for item in preferred)


def _normalize_for_match(value: str) -> str:
    return " ".join(value.casefold().split())


def _valid_question_indexes(indexes: list[int], question_count: int) -> list[int]:
    return _unique_indexes([index for index in indexes if 0 <= index < question_count])


def _unique_indexes(indexes: list[int]) -> list[int]:
    return list(dict.fromkeys(indexes))


def _unique(items: list[str]) -> list[str]:
    return list(dict.fromkeys(item for item in items if item))


def _check_before_side_effect(check: Callable[[], None] | None) -> None:
    """在每个可启动的 provider、fetch 或 LLM 操作前传播 Rich Tool 的取消令牌。"""
    if check is not None:
        check()


def _is_recoverable_llm_stage_failure(error: ToolExecutionError) -> bool:
    """只恢复研究节点自身的请求或结构异常，绝不吞掉取消、配置和外部前提错误。"""
    return error.error_code in {"research_llm_request_failed", "research_llm_response_invalid"}
