"""DeepSearch 阶段展示投影。

这里把 Python 研究工作记忆中的事实收敛为可实时传输、可持久化的展示数据。它不承担
网页正文、完整 evidence package、prompt 或模型原始响应的传输责任。
"""

from __future__ import annotations

from typing import Any
from urllib.parse import urlparse

from app.deepsearch.models import DeepSearchArtifactDescriptor, DeepSearchPhase, DeepSearchRunState
from app.research.models import CandidateSource, EvidenceEntry, FetchResult


PRESENTATION_SCHEMA_VERSION = 1
MAX_SOURCES = 8
MAX_EVIDENCE = 12
MAX_TITLE_CHARS = 240
MAX_SNIPPET_CHARS = 360
MAX_REASON_CHARS = 240
MAX_CLAIM_CHARS = 400
MAX_QUOTE_PREVIEW_CHARS = 240
MAX_SUMMARY_CHARS = 900
MAX_LIMITATION_CHARS = 240


def build_presentation(
    phase: DeepSearchPhase,
    state: DeepSearchRunState,
    stage_data: dict[str, Any] | None = None,
    artifact: DeepSearchArtifactDescriptor | None = None,
) -> tuple[str, dict[str, Any]] | None:
    """返回阶段稳定的 presentation kind 及其安全数据。

    调用点只传递研究内存和临时阶段事实；所有字段均在本模块再次限长，防止上游搜索
    结果、抓取失败信息或模型文本绕过展示边界。
    """
    data = stage_data or {}
    iteration = _positive_int(data.get("iteration"), state.iteration_number)

    if phase is DeepSearchPhase.SEARCH_COMPLETED:
        return (
            "deep_search.search_results.v1",
            {
                "iteration": iteration,
                "queries": [
                    _text(getattr(item, "query", item), MAX_SNIPPET_CHARS)
                    for item in _stage_queries(data, state)[:MAX_SOURCES]
                ],
                "sources": [_source_item(item, include_snippet=True) for item in state.sources[-MAX_SOURCES:]],
            },
        )
    if phase is DeepSearchPhase.SOURCE_SELECTION_COMPLETED:
        selected = _source_list(data.get("selectedSources"))
        return (
            "deep_search.source_selection.v1",
            {
                "iteration": iteration,
                "usedFallback": bool(data.get("usedFallback", False)),
                "sources": [_selection_item(item) for item in selected[:MAX_SOURCES]],
            },
        )
    if phase is DeepSearchPhase.FETCH_COMPLETED:
        return (
            "deep_search.fetch_results.v1",
            {
                "iteration": iteration,
                "fallbackReason": _optional_text(data.get("fallbackReason"), MAX_REASON_CHARS),
                "sources": _fetch_items(
                    _source_list(data.get("selectedSources")),
                    _fetch_list(data.get("fetchedResults")),
                ),
            },
        )
    if phase is DeepSearchPhase.EVIDENCE_VERIFIED:
        source_by_id = {source.source_id: source for source in state.sources}
        entries = _evidence_list(data.get("evidenceEntries"))
        return (
            "deep_search.evidence_summary.v1",
            {
                "iteration": iteration,
                "newEvidenceCount": _non_negative_int(data.get("newEvidenceCount")),
                "evidenceCount": _non_negative_int(data.get("evidenceCount")),
                "evidence": [_evidence_item(item, source_by_id.get(item.source_id)) for item in entries[:MAX_EVIDENCE]],
            },
        )
    if phase is DeepSearchPhase.ARTIFACT_CREATED and artifact is not None:
        return (
            "deep_search.artifact.v1",
            {
                "artifactId": artifact.artifact_id,
                "name": _text(artifact.name, MAX_TITLE_CHARS),
                "artifactType": _text(artifact.artifact_type, 120),
                "mimeType": _text(artifact.mime_type, 120),
                "summary": _text(artifact.content_summary, MAX_SUMMARY_CHARS),
                "fileSize": artifact.file_size,
            },
        )
    if phase is DeepSearchPhase.RESEARCH_COMPLETED:
        return (
            "deep_search.completed.v1",
            {
                "summary": _text(data.get("summary"), MAX_SUMMARY_CHARS),
                "evidenceCount": _non_negative_int(data.get("evidenceCount")),
                "researchOutcome": _text(data.get("researchOutcome"), 80),
                "stopReason": _text(data.get("stopReason"), MAX_REASON_CHARS),
                "limitations": [_text(item, MAX_LIMITATION_CHARS) for item in state.limitations[:3]],
            },
        )
    return None


def _stage_queries(data: dict[str, Any], state: DeepSearchRunState) -> list[Any]:
    explicit = data.get("queries")
    if isinstance(explicit, list):
        return explicit
    if not state.iterations:
        return []
    return state.iterations[-1].queries


def _source_item(source: CandidateSource, *, include_snippet: bool) -> dict[str, Any]:
    item = {
        "sourceId": _text(source.source_id, 96),
        "title": _text(source.title, MAX_TITLE_CHARS),
        "url": _public_url(source.url),
        "domain": _text(source.domain, 160),
        "provider": _text(source.provider, 80),
    }
    if include_snippet:
        item["snippet"] = _text(source.snippet, MAX_SNIPPET_CHARS)
    return item


def _selection_item(source: CandidateSource) -> dict[str, Any]:
    item = _source_item(source, include_snippet=False)
    item["reason"] = _optional_text(source.selection_reason, MAX_REASON_CHARS)
    return item


def _fetch_items(sources: list[CandidateSource], fetched: list[FetchResult]) -> list[dict[str, Any]]:
    fetched_by_id = {item.source_id: item for item in fetched}
    result = []
    for source in sources[:MAX_SOURCES]:
        fetch = fetched_by_id.get(source.source_id)
        result.append({
            **_source_item(source, include_snippet=False),
            "status": source.status.value,
            "contentLength": len(fetch.content) if fetch is not None else 0,
            "truncated": bool(fetch.truncated) if fetch is not None else False,
            "errorCode": _optional_text(source.fetch_error_code, 120),
        })
    return result


def _evidence_item(entry: EvidenceEntry, source: CandidateSource | None) -> dict[str, Any]:
    return {
        "sourceId": _text(entry.source_id, 96),
        "title": _text(source.title if source else "", MAX_TITLE_CHARS),
        "url": _public_url(source.url) if source else "",
        "claim": _text(entry.claim, MAX_CLAIM_CHARS),
        "quotePreview": _text(entry.quote, MAX_QUOTE_PREVIEW_CHARS),
        "verification": "verified" if entry.quote_verified else "unverified",
    }


def _source_list(value: Any) -> list[CandidateSource]:
    return [item for item in value if isinstance(item, CandidateSource)] if isinstance(value, list) else []


def _fetch_list(value: Any) -> list[FetchResult]:
    return [item for item in value if isinstance(item, FetchResult)] if isinstance(value, list) else []


def _evidence_list(value: Any) -> list[EvidenceEntry]:
    return [item for item in value if isinstance(item, EvidenceEntry)] if isinstance(value, list) else []


def _public_url(value: str) -> str:
    parsed = urlparse(value)
    return value if parsed.scheme in {"http", "https"} and parsed.netloc else ""


def _text(value: Any, limit: int) -> str:
    return " ".join(str(value or "").split())[:limit]


def _optional_text(value: Any, limit: int) -> str | None:
    text = _text(value, limit)
    return text or None


def _positive_int(value: Any, fallback: int) -> int:
    return value if isinstance(value, int) and value > 0 else max(fallback, 0)


def _non_negative_int(value: Any) -> int:
    return value if isinstance(value, int) and value >= 0 else 0
