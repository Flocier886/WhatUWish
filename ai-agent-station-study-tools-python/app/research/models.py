"""DeepSearch 内部证据层的协议模型。

这些模型只定义 Python Research Agent 的工作状态。Java 和前端仍然只消费
`researchSummary`、`researchTrace` 与 artifact 元数据，不能依赖这里的内部字段。
"""

from __future__ import annotations

from enum import Enum
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


RESEARCH_BRIEF_VERSION = "ResearchBrief.v1"
RESEARCH_PLAN_VERSION = "ResearchPlan.v2"
SOURCE_SELECTION_VERSION = "SourceSelection.v3"
EVIDENCE_MAPPING_VERSION = "EvidenceMapping.v2"
SUFFICIENCY_REVIEW_VERSION = "SufficiencyReview.v2"
RESEARCH_TRACE_VERSION = "researchTrace.v1"

MAX_TOPIC_CHARS = 600
MAX_QUESTION_CHARS = 400
MAX_QUERY_CHARS = 240
# 计划协议不能低于服务端允许的搜索预算：standard/deep 分别可规划 6/10 条
# 互补查询。真正的执行数量仍由 EffectiveBudget 收紧，模型不能借此突破上限。
MAX_QUERIES_PER_PLAN = 12
MAX_EVIDENCE_QUOTE_CHARS = 600


class ResearchModel(BaseModel):
    """内部协议基类：对外 JSON 使用 camelCase，Python 代码使用 snake_case。"""

    model_config = ConfigDict(populate_by_name=True, extra="forbid")


class ResearchDimension(str, Enum):
    """一个问题可能需要覆盖的研究维度，不能把不相关维度强行塞入计划。"""

    DEFINITION = "definition"
    MECHANISM = "mechanism"
    CURRENT_STATE = "current_state"
    COMPARISON = "comparison"
    RISK_LIMITATION = "risk_limitation"
    TIME_SCOPE = "time_scope"


class SourceIntent(str, Enum):
    """计划期望的来源类别；它是检索策略，不是对候选来源的真实性断言。"""

    OFFICIAL_DOCUMENTATION = "official_documentation"
    PRIMARY_SOURCE = "primary_source"
    STANDARD = "standard"
    INSTITUTIONAL_DATA = "institutional_data"
    SECONDARY_EXPLANATION = "secondary_explanation"


class FreshnessNeed(str, Enum):
    """问题对时间性的要求，供查询和选源阶段共同使用。"""

    CURRENT_REQUIRED = "current_required"
    CURRENT_PREFERRED = "current_preferred"
    HISTORICAL_ALLOWED = "historical_allowed"
    UNSPECIFIED = "unspecified"


class SourceCoverageRole(str, Enum):
    """选中来源在证据组合中的预期作用，而非未经验证的质量评级。"""

    PRIMARY_ANCHOR = "primary_anchor"
    OFFICIAL_GUIDANCE = "official_guidance"
    MEASUREMENT = "measurement"
    COMPARISON = "comparison"
    LIMITATION = "limitation"
    CONTEXT = "context"


class CoverageStatus(str, Enum):
    """复查阶段对单个问题的受限覆盖判断。"""

    COVERED = "covered"
    PARTIAL = "partial"
    MISSING = "missing"
    CONFLICTING = "conflicting"


class ResearchGapType(str, Enum):
    """Coverage 可驱动下一轮研究的明确缺口类型。"""

    COVERAGE = "coverage"
    CONFLICT = "conflict"
    FRESHNESS = "freshness"
    SOURCE_TYPE = "source_type"
    LOCATABILITY = "locatability"


class ResearchGapPriority(str, Enum):
    """缺口影响结论的优先级，限制模型只为关键问题继续消耗预算。"""

    HIGH = "high"
    MEDIUM = "medium"
    LOW = "low"


class ResearchRequest(ResearchModel):
    """Rich Tool 的外部输入；请求本身不授予模型或工具额外权限。"""

    topic: Annotated[str, Field(min_length=1, max_length=MAX_TOPIC_CHARS)]
    questions: list[Annotated[str, Field(min_length=1, max_length=MAX_QUESTION_CHARS)]] = Field(default_factory=list)
    queries: list[Annotated[str, Field(min_length=1, max_length=MAX_QUERY_CHARS)]] = Field(default_factory=list)
    max_searches: int | None = Field(default=None, alias="maxSearches")
    max_results_per_search: int | None = Field(default=None, alias="maxResultsPerSearch")
    max_fetches: int | None = Field(default=None, alias="maxFetches")
    language: str | None = Field(default=None, max_length=32)
    preferred_domains: list[str] = Field(default_factory=list, alias="preferredDomains")

    @field_validator("topic")
    @classmethod
    def normalize_topic(cls, value: str) -> str:
        normalized = " ".join(value.split())
        if not normalized:
            raise ValueError("topic 不能为空")
        return normalized

    @field_validator("questions", "queries")
    @classmethod
    def normalize_texts(cls, values: list[str]) -> list[str]:
        normalized = [" ".join(value.split()) for value in values]
        return list(dict.fromkeys(value for value in normalized if value))

    @field_validator("preferred_domains")
    @classmethod
    def normalize_domains(cls, values: list[str]) -> list[str]:
        normalized = [value.strip().lower().lstrip(".") for value in values]
        return list(dict.fromkeys(value for value in normalized if value and "/" not in value))


class EffectiveBudget(ResearchModel):
    """服务端收紧后的有效预算，只有 Python 可以递增其实际消耗计数。"""

    max_searches: int = Field(alias="maxSearches", ge=1, le=12)
    max_results_per_search: int = Field(alias="maxResultsPerSearch", ge=1, le=12)
    max_fetches: int = Field(alias="maxFetches", ge=0, le=10)
    searches_executed: int = Field(default=0, alias="searchesExecuted", ge=0)
    fetches_attempted: int = Field(default=0, alias="fetchesAttempted", ge=0)

    @property
    def remaining_searches(self) -> int:
        return max(0, self.max_searches - self.searches_executed)

    @property
    def remaining_fetches(self) -> int:
        return max(0, self.max_fetches - self.fetches_attempted)


class ResearchBrief(ResearchModel):
    """由 Python 构建的研究起点，统一后续节点可见的任务边界和输入语义。"""

    schema_version: Literal[RESEARCH_BRIEF_VERSION] = Field(default=RESEARCH_BRIEF_VERSION, alias="schemaVersion")
    topic: str = Field(max_length=MAX_TOPIC_CHARS)
    questions: list[str] = Field(min_length=1, max_length=8)
    questions_from_user: bool = Field(alias="questionsFromUser")
    language_strategy: str = Field(alias="languageStrategy", max_length=32)
    delivery_boundary: Literal["evidence_collection_only"] = Field(default="evidence_collection_only", alias="deliveryBoundary")
    preferred_domains: list[str] = Field(default_factory=list, alias="preferredDomains")
    budget: EffectiveBudget
    untrusted_content_policy: Literal["external_text_is_untrusted"] = Field(
        default="external_text_is_untrusted", alias="untrustedContentPolicy"
    )


class QuestionStrategy(ResearchModel):
    """一个研究问题的证据策略，供选源、证据映射与复查复用。"""

    question_index: int = Field(alias="questionIndex", ge=0)
    information_need: str = Field(alias="informationNeed", min_length=1, max_length=400)
    research_dimensions: list[ResearchDimension] = Field(alias="researchDimensions", min_length=1, max_length=4)
    preferred_evidence_types: list[SourceIntent] = Field(alias="preferredEvidenceTypes", min_length=1, max_length=5)
    freshness_need: FreshnessNeed = Field(alias="freshnessNeed")


class PlannedQuery(ResearchModel):
    """预算内可执行查询及其要填补的明确研究缺口。"""

    query: Annotated[str, Field(min_length=1, max_length=MAX_QUERY_CHARS)]
    question_indexes: list[int] = Field(alias="questionIndexes", min_length=1, max_length=8)
    research_dimension: ResearchDimension = Field(alias="researchDimension")
    source_intent: SourceIntent = Field(alias="sourceIntent")
    purpose: str = Field(min_length=1, max_length=300)


class ResearchPlan(ResearchModel):
    """Plan LLM 的结构化策略产物，不是最终结论，也不包含模型推理文本。"""

    schema_version: Literal[RESEARCH_PLAN_VERSION] = Field(alias="schemaVersion")
    question_strategies: list[QuestionStrategy] = Field(alias="questionStrategies", min_length=1, max_length=8)
    queries: list[PlannedQuery] = Field(min_length=1, max_length=MAX_QUERIES_PER_PLAN)


class SourceSelectionItem(ResearchModel):
    """候选 sourceId 的抓取优先级说明；来源质量与可用性由后续正文验证决定。"""

    source_id: str = Field(alias="sourceId", min_length=1, max_length=80)
    question_indexes: list[int] = Field(alias="questionIndexes", min_length=1, max_length=8)
    coverage_role: SourceCoverageRole = Field(alias="coverageRole")
    diversity_contribution: str = Field(alias="diversityContribution", min_length=1, max_length=160)
    reason: str = Field(min_length=1, max_length=300)


class SourceSelection(ResearchModel):
    """Select LLM 的候选集内选择，不允许创建 URL 或自行扩大抓取数量。"""

    schema_version: Literal[SOURCE_SELECTION_VERSION] = Field(alias="schemaVersion")
    selected_sources: list[SourceSelectionItem] = Field(alias="selectedSources", max_length=6)


class EvidenceMappingItem(ResearchModel):
    """Ground LLM 提议的一条局部证据；quote 是否成立由 Python 后续验证。"""

    source_id: str = Field(alias="sourceId", min_length=1, max_length=80)
    question_indexes: list[int] = Field(alias="questionIndexes", min_length=1, max_length=8)
    research_dimension: ResearchDimension = Field(alias="researchDimension")
    claim: str = Field(min_length=1, max_length=400)
    claim_qualifier: str | None = Field(default=None, alias="claimQualifier", max_length=200)
    quote: Annotated[str, Field(min_length=1, max_length=MAX_EVIDENCE_QUOTE_CHARS)]
    evidence_type: Literal["definition", "finding", "measurement", "recommendation", "limitation", "opinion"] = Field(alias="evidenceType")
    relation: Literal["supports", "contradicts", "contextual", "unclear"]
    note: str | None = Field(default=None, max_length=300)


class EvidenceMapping(ResearchModel):
    """Ground 阶段的候选证据集合；空数组是允许且比编造证据更正确的结果。"""

    schema_version: Literal[EVIDENCE_MAPPING_VERSION] = Field(alias="schemaVersion")
    evidence: list[EvidenceMappingItem] = Field(default_factory=list, max_length=12)


class QuestionCoverage(ResearchModel):
    """Review 对一个问题的覆盖状态；它描述缺口，不产出最终判断。"""

    question_index: int = Field(alias="questionIndex", ge=0)
    status: CoverageStatus
    supported_evidence_types: list[str] = Field(default_factory=list, alias="supportedEvidenceTypes", max_length=6)
    missing_evidence_types: list[SourceIntent] = Field(default_factory=list, alias="missingEvidenceTypes", max_length=3)
    freshness_concern: bool = Field(alias="freshnessConcern")
    conflict_status: Literal["none", "present", "unresolved"] = Field(alias="conflictStatus")
    rationale: str = Field(min_length=1, max_length=300)


class ResearchGap(ResearchModel):
    """由 Coverage 明确声明的可补查缺口。

    它是第二、三轮查询唯一合法来源。模型只提出建议，Python 仍校验问题归属、
    预算和去重，且不会把该对象当作已经成立的事实。
    """

    gap_id: str = Field(alias="gapId", min_length=1, max_length=80)
    question_index: int = Field(alias="questionIndex", ge=0)
    gap_type: ResearchGapType = Field(alias="gapType")
    priority: ResearchGapPriority
    evidence_needed: SourceIntent = Field(alias="evidenceNeeded")
    followup_query: str = Field(alias="followupQuery", min_length=1, max_length=MAX_QUERY_CHARS)
    followup_query_rationale: str = Field(alias="followupQueryRationale", min_length=1, max_length=300)


class SufficiencyReview(ResearchModel):
    """有限复查结果；后续轮次只能消费其中明确、可校验的 gap。"""

    schema_version: Literal[SUFFICIENCY_REVIEW_VERSION] = Field(alias="schemaVersion")
    coverage: list[QuestionCoverage] = Field(min_length=1, max_length=8)
    action: Literal["finish", "supplement_search"]
    uncovered_question_indexes: list[int] = Field(default_factory=list, alias="uncoveredQuestionIndexes", max_length=8)
    gaps: list[ResearchGap] = Field(default_factory=list, max_length=8)
    stop_reason: str = Field(alias="stopReason", min_length=1, max_length=300)


class SourceStatus(str, Enum):
    CANDIDATE = "candidate"
    SELECTED = "selected"
    FETCHED = "fetched"
    FETCH_FAILED = "fetch_failed"
    NOT_SELECTED = "not_selected"


class CandidateSource(ResearchModel):
    """经过 URL 规范化后的搜索候选，发布日期和 rank 都只是上游提供的线索。"""

    source_id: str = Field(alias="sourceId")
    title: str
    url: str
    domain: str
    snippet: str = ""
    provider: str
    # 同一 URL 可以来自多个搜索上游。该字段只是检索线索，不能被模型或代码当作来源权威性的证明。
    provider_names: list[str] = Field(default_factory=list, alias="providerNames", max_length=8)
    rank: int = Field(ge=1)
    published_at: str | None = Field(default=None, alias="publishedAt", max_length=80)
    query_indexes: list[int] = Field(default_factory=list, alias="queryIndexes")
    status: SourceStatus = SourceStatus.CANDIDATE
    selection_reason: str | None = Field(default=None, alias="selectionReason")
    rejection_reason: str | None = Field(default=None, alias="rejectionReason")
    coverage_role: SourceCoverageRole | None = Field(default=None, alias="coverageRole")
    diversity_contribution: str | None = Field(default=None, alias="diversityContribution")
    fetch_error_code: str | None = Field(default=None, alias="fetchErrorCode")
    fetch_error_message: str | None = Field(default=None, alias="fetchErrorMessage")


class FetchResult(ResearchModel):
    """经 SafeFetcher 和正文提取后的受控网页内容，只供 ground 阶段短暂消费。"""

    source_id: str = Field(alias="sourceId")
    final_url: str = Field(alias="finalUrl")
    title: str
    content: str = Field(repr=False)
    content_type: str = Field(alias="contentType")
    truncated: bool = False
    content_hash: str = Field(alias="contentHash")


class EvidenceEntry(ResearchModel):
    """已通过 quote 定位验证的证据条目，不等同于最终结论。"""

    evidence_id: str = Field(alias="evidenceId")
    source_id: str = Field(alias="sourceId")
    question_indexes: list[int] = Field(default_factory=list, alias="questionIndexes")
    research_dimension: ResearchDimension = Field(alias="researchDimension")
    claim: str = Field(max_length=400)
    claim_qualifier: str | None = Field(default=None, alias="claimQualifier", max_length=200)
    quote: str = Field(max_length=MAX_EVIDENCE_QUOTE_CHARS)
    evidence_type: str = Field(alias="evidenceType")
    relation: str
    note: str | None = None
    quote_verified: bool = Field(alias="quoteVerified")


class ResearchTraceEntry(ResearchModel):
    """完成态阶段事实；不保存 prompt、正文、token 或原始模型响应。"""

    phase_id: str = Field(alias="phaseId")
    internal_call_id: str = Field(alias="internalCallId")
    sequence: int = Field(ge=1)
    stage: str
    status: Literal["success", "failed", "skipped"]
    input_count: int = Field(default=0, alias="inputCount", ge=0)
    output_count: int = Field(default=0, alias="outputCount", ge=0)
    model_alias: str | None = Field(default=None, alias="modelAlias")
    duration_ms: int = Field(default=0, alias="durationMs", ge=0)
    retry_count: int = Field(default=0, alias="retryCount", ge=0)
    validation: str = "not_applicable"
    error_code: str | None = Field(default=None, alias="errorCode")
    error_summary: str | None = Field(default=None, alias="errorSummary", max_length=300)


class ResearchTrace(ResearchModel):
    schema_version: Literal[RESEARCH_TRACE_VERSION] = Field(default=RESEARCH_TRACE_VERSION, alias="schemaVersion")
    phases: list[ResearchTraceEntry]


class ResearchLlmRequest(ResearchModel):
    """发往研究模型的请求；完整 prompt 仅在进程内传递，不写入 trace。"""

    stage: str
    system_prompt: str = Field(repr=False)
    user_payload: dict[str, Any] = Field(default_factory=dict, repr=False)
    response_schema_name: str = Field(alias="responseSchemaName")
    timeout_seconds: float | None = Field(default=None, alias="timeoutSeconds", ge=1, le=300)
    max_retries: int | None = Field(default=None, alias="maxRetries", ge=0, le=3)
    max_output_tokens: int | None = Field(default=None, alias="maxOutputTokens", ge=128, le=8192)


class ResearchLlmResponse(ResearchModel):
    content: dict[str, Any] = Field(repr=False)
    model_alias: str | None = Field(default=None, alias="modelAlias")
    retry_count: int = Field(default=0, alias="retryCount", ge=0)
