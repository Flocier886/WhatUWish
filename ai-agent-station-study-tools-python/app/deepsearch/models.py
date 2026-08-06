"""DeepSearch 的运行内状态和对外结果协议。

这些对象只描述单次深度研究工具调用。它们不能替代 Java ledger、跨 Run memory，
也不保存网页正文、完整 prompt 或模型原始响应。
"""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum

from datetime import datetime
from typing import Any

from pydantic import Field, field_validator

from app.research.models import (
    CandidateSource,
    EffectiveBudget,
    EvidenceEntry,
    FetchResult,
    ResearchBrief,
    ResearchModel,
    ResearchPlan,
    ResearchRequest,
    SufficiencyReview,
)
from app.runtime.artifact_storage import StoredArtifact


DEEP_SEARCH_RESULT_VERSION = "deep_search_result.v1"
DEEP_SEARCH_EVENT_VERSION = "deep_search_event.v1"
DEEP_SEARCH_ARTIFACT_VERSION = "research_evidence_package.v1"
DEEP_SEARCH_REPORT_VERSION = "DeepSearchReport.v1"


class ResearchDepth(str, Enum):
    """研究深度只影响默认策略，不能绕过运行时设置的硬上限。"""

    QUICK = "quick"
    STANDARD = "standard"
    DEEP = "deep"


class DeepSearchStartRequest(ResearchModel):
    """独立 Rich API 的研究请求，不依赖 Java 或通用工具执行模型。"""

    topic: str = Field(min_length=1, max_length=600)
    questions: list[str] = Field(default_factory=list, max_length=8)
    language: str | None = Field(default=None, max_length=32)
    preferred_domains: list[str] = Field(default_factory=list, alias="preferredDomains", max_length=8)
    research_depth: ResearchDepth = Field(default=ResearchDepth.STANDARD, alias="researchDepth")
    execution_id: str | None = Field(default=None, alias="executionId", max_length=160)

    @field_validator("execution_id")
    @classmethod
    def normalize_execution_id(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = " ".join(value.split())
        return normalized or None

    def as_evidence_request(self) -> ResearchRequest:
        """转换为旧证据层输入，避免 DeepSearch 将运行时权限下放给请求。"""
        return ResearchRequest.model_validate({
            "topic": self.topic,
            "questions": self.questions,
            "language": self.language,
            "preferredDomains": self.preferred_domains,
        })


class DeepSearchPhase(str, Enum):
    RESEARCH_STARTED = "research_started"
    PLAN_COMPLETED = "plan_completed"
    ITERATION_STARTED = "iteration_started"
    SEARCH_STARTED = "search_started"
    SEARCH_COMPLETED = "search_completed"
    SOURCE_SELECTION_COMPLETED = "source_selection_completed"
    FETCH_STARTED = "fetch_started"
    FETCH_COMPLETED = "fetch_completed"
    EVIDENCE_VERIFIED = "evidence_verified"
    COVERAGE_REVIEWED = "coverage_reviewed"
    ARTIFACT_CREATED = "artifact_created"
    RESEARCH_COMPLETED = "research_completed"
    RESEARCH_FAILED = "research_failed"
    RESEARCH_CANCELLED = "research_cancelled"


class DeepSearchStatus(str, Enum):
    RUNNING = "running"
    COMPLETED = "completed"
    PARTIAL_SUCCESS = "partial_success"
    FAILED = "failed"
    CANCELLED = "cancelled"


class DeepSearchDeliveryDisposition(str, Enum):
    """最终交付对 Java 调用方的语义，不等同于覆盖程度。"""

    TERMINAL_COMPLETED = "terminal_completed"
    TERMINAL_PARTIAL = "terminal_partial"
    CALLER_ACTION_REQUIRED = "caller_action_required"
    FAILED_UNRECOVERABLE = "failed_unrecoverable"


class DeepSearchResearchOutcome(str, Enum):
    """研究证据质量。它和工作流是否已交付是两个概念：有限甚至不足的证据也能产出完整、诚实的研究证据包。
    """

    EVIDENCE_SUFFICIENT = "evidence_sufficient"
    EVIDENCE_LIMITED = "evidence_limited"
    EVIDENCE_INSUFFICIENT = "evidence_insufficient"


class DeepSearchCallerAction(str, Enum):
    """仅在不能交付 artifact 时请求 Java/ReAct 处理的外部前提。"""

    NONE = "none"
    CHECK_CONFIGURATION = "check_configuration"
    REFRESH_OR_REPLACE_CREDENTIALS = "refresh_or_replace_credentials"
    WAIT_FOR_PROVIDER_QUOTA = "wait_for_provider_quota"
    RETRY_LATER = "retry_later"
    USE_OTHER_CAPABILITY = "use_other_capability"


class DeepSearchDeliveryMode(str, Enum):
    """研究证据包的生成方式，供审计和后续展示使用。"""

    MODEL_SYNTHESIZED = "model_synthesized"
    REDUCED_INPUT_SYNTHESIZED = "reduced_input_synthesized"
    EVIDENCE_ONLY = "evidence_only"
    INSUFFICIENT_EVIDENCE = "insufficient_evidence"


class DeepSearchArtifactDescriptor(ResearchModel):
    """独立领域 artifact 描述；Java 后续负责平台资产登记与权限。"""

    artifact_id: str = Field(alias="artifactId")
    name: str
    artifact_type: str = Field(alias="artifactType")
    artifact_role: str = Field(alias="artifactRole")
    visibility: str
    source_type: str = Field(alias="sourceType")
    source_name: str = Field(alias="sourceName")
    file_name: str = Field(alias="fileName")
    storage_type: str = Field(alias="storageType")
    storage_key: str = Field(alias="storageKey")
    storage_ref: str = Field(alias="storageRef")
    content_summary: str = Field(alias="contentSummary", max_length=1200)
    mime_type: str = Field(alias="mimeType")
    file_size: int = Field(alias="fileSize", ge=0)
    file_hash: str = Field(alias="fileHash")
    metadata: dict[str, Any] = Field(default_factory=dict)


class DeepSearchEvent(ResearchModel):
    """可安全传输的产品阶段事实，禁止承载 prompt、网页正文或原始响应。"""

    schema_version: str = Field(default=DEEP_SEARCH_EVENT_VERSION, alias="schemaVersion")
    event_id: str = Field(alias="eventId", min_length=1, max_length=80)
    execution_id: str = Field(alias="executionId", min_length=1, max_length=160)
    sequence: int = Field(ge=1)
    phase: DeepSearchPhase
    status: DeepSearchStatus
    occurred_at: datetime = Field(alias="occurredAt")
    summary: str = Field(min_length=1, max_length=1200)
    data: dict[str, Any] = Field(default_factory=dict)
    presentation: dict[str, Any] | None = None


class DeepSearchResult(ResearchModel):
    """Rich API 的最终领域结果，不包含 Java observation、ledger 或前端字段。"""

    schema_version: str = Field(default=DEEP_SEARCH_RESULT_VERSION, alias="schemaVersion")
    execution_id: str = Field(alias="executionId", min_length=1, max_length=160)
    research_execution_id: str = Field(alias="researchExecutionId", min_length=1, max_length=160)
    status: DeepSearchStatus
    delivery_disposition: DeepSearchDeliveryDisposition = Field(alias="deliveryDisposition")
    research_outcome: DeepSearchResearchOutcome = Field(
        default=DeepSearchResearchOutcome.EVIDENCE_INSUFFICIENT, alias="researchOutcome"
    )
    caller_action: DeepSearchCallerAction = Field(default=DeepSearchCallerAction.NONE, alias="callerAction")
    research_scope_fingerprint: str = Field(alias="researchScopeFingerprint", min_length=16, max_length=96)
    delivery_mode: DeepSearchDeliveryMode = Field(alias="deliveryMode")
    summary: str = Field(min_length=1, max_length=1800)
    presentation_summary: str = Field(alias="presentationSummary", min_length=1, max_length=1200)
    sources: list[dict[str, Any]] = Field(default_factory=list, max_length=48)
    evidence: list[dict[str, Any]] = Field(default_factory=list, max_length=48)
    coverage_review: dict[str, Any] | None = Field(default=None, alias="coverageReview")
    limitations: list[str] = Field(default_factory=list, max_length=24)
    stop_reason: str = Field(alias="stopReason", min_length=1, max_length=300)
    stage_summaries: list[dict[str, Any]] = Field(default_factory=list, alias="stageSummaries", max_length=32)
    artifacts: list[DeepSearchArtifactDescriptor] = Field(default_factory=list, max_length=4)


class DeepSearchCitation(ResearchModel):
    """最终研究结论的引用索引，sourceId 必须指向已验证 evidence。"""

    source_id: str = Field(alias="sourceId", min_length=1, max_length=96)
    claim: str = Field(min_length=1, max_length=500)


class DeepSearchReport(ResearchModel):
    """研究写作节点的结构化输出，不承担 HTML/PPT 等报告交付责任。"""

    schema_version: str = Field(default=DEEP_SEARCH_REPORT_VERSION, alias="schemaVersion")
    executive_summary: str = Field(alias="executiveSummary", min_length=1, max_length=1800)
    answer_markdown: str = Field(alias="answerMarkdown", min_length=1, max_length=14_000)
    citations: list[DeepSearchCitation] = Field(default_factory=list, max_length=24)
    limitations: list[str] = Field(default_factory=list, max_length=12)


@dataclass
class DeepSearchIteration:
    """单轮可展示的受控事实，不放入网页正文或模型原文。"""

    number: int
    queries: list[str] = field(default_factory=list)
    source_count: int = 0
    evidence_count: int = 0
    review_action: str | None = None
    review_summary: str | None = None


@dataclass
class DeepSearchRunState:
    """单次工具调用内的工作记忆，所有跨轮决策都必须显式经过它。"""

    request: DeepSearchStartRequest
    request_for_evidence: ResearchRequest
    budget: EffectiveBudget
    max_iterations: int
    brief: ResearchBrief | None = None
    plan: ResearchPlan | None = None
    iteration_number: int = 0
    attempted_queries: list[str] = field(default_factory=list)
    query_fingerprints: set[str] = field(default_factory=set)
    sources: list[CandidateSource] = field(default_factory=list)
    fetched: list[FetchResult] = field(default_factory=list)
    evidence: list[EvidenceEntry] = field(default_factory=list)
    review: SufficiencyReview | None = None
    iterations: list[DeepSearchIteration] = field(default_factory=list)
    limitations: list[str] = field(default_factory=list)
    stop_reason: str | None = None
    delivery_mode: DeepSearchDeliveryMode = DeepSearchDeliveryMode.MODEL_SYNTHESIZED
    research_outcome: DeepSearchResearchOutcome = DeepSearchResearchOutcome.EVIDENCE_INSUFFICIENT


@dataclass(frozen=True)
class DeepSearchRunResult:
    """工具完成时的内部结果；外层 Tool 再按 observation/structured/artifact 分层。"""

    state: DeepSearchRunState
    report: DeepSearchReport
    artifact: StoredArtifact
    status: str
