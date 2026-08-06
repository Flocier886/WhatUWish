"""研究写作节点：用有界模型写作和确定性证据包完成正式交付。"""

from __future__ import annotations

from app.deepsearch.models import (
    DeepSearchCitation,
    DeepSearchDeliveryMode,
    DeepSearchReport,
    DeepSearchRunState,
)
from app.deepsearch.prompts import WRITE_STAGE, writer_prompt
from app.research.settings import ResearchWriterSettings
from app.research.stages import ResearchStageRunner
from app.runtime.errors import ToolExecutionError


class WriterNode:
    """最终研究交付节点。

    它先尝试完整证据包写作，再以裁剪后的材料重试；两次模型交付都失败时，基于已经
    quote 验证的 evidence 构造正式 Markdown。确定性降级绝不扩大事实，只保证已得到的
    证据不会因为模型一次超时、上游抖动或 JSON 失败而丢失。
    """

    def run(
        self,
        runner: ResearchStageRunner,
        state: DeepSearchRunState,
        settings: ResearchWriterSettings,
    ) -> DeepSearchReport:
        primary_payload = self._payload(state, settings.primary_input_chars)
        try:
            report = self._write(runner, state, primary_payload, settings)
            state.delivery_mode = DeepSearchDeliveryMode.MODEL_SYNTHESIZED
            return self._validate_citations(report, state)
        except ToolExecutionError as primary_error:
            state.limitations.append("最终研究写作首轮未成功，正在以裁剪后的已验证证据完成受控重试。")
            retry_payload = self._payload(state, settings.retry_input_chars)
            try:
                report = self._write(runner, state, retry_payload, settings)
                state.delivery_mode = DeepSearchDeliveryMode.REDUCED_INPUT_SYNTHESIZED
                return self._validate_citations(report, state)
            except ToolExecutionError as retry_error:
                state.delivery_mode = DeepSearchDeliveryMode.EVIDENCE_ONLY
                state.limitations.append(
                    "模型综合写作在本次运行内未成功，已改用可引用的已验证证据包完成交付。"
                )
                return self._evidence_only_report(state, primary_error, retry_error)

    def _write(
        self,
        runner: ResearchStageRunner,
        state: DeepSearchRunState,
        payload: dict[str, object],
        settings: ResearchWriterSettings,
    ) -> DeepSearchReport:
        return runner.run(
            stage=WRITE_STAGE,
            schema_name="DeepSearchReport.v1",
            model_type=DeepSearchReport,
            system_prompt=writer_prompt(),
            payload=payload,
            input_count=len(state.evidence),
            timeout_seconds=settings.timeout_seconds,
            max_retries=settings.max_retries,
            max_output_tokens=settings.max_output_tokens,
        )

    def _payload(self, state: DeepSearchRunState, evidence_chars: int) -> dict[str, object]:
        """按证据公平裁剪输入，避免首个来源或首个问题占满 Writer 上下文。"""
        evidence = _trim_evidence(state, evidence_chars)
        source_ids = {item["sourceId"] for item in evidence}
        source_directory = [
            {"sourceId": source.source_id, "title": source.title, "url": source.url, "domain": source.domain}
            for source in state.sources
            if source.source_id in source_ids
        ]
        return {
            "researchBrief": state.brief.model_dump(by_alias=True) if state.brief else {},
            "researchPlan": state.plan.model_dump(by_alias=True) if state.plan else {},
            "verifiedEvidence": evidence,
            "coverageReview": state.review.model_dump(by_alias=True) if state.review else None,
            "sourceDirectory": source_directory,
            "limitations": state.limitations[:12],
            "stopReason": state.stop_reason,
        }

    @staticmethod
    def _validate_citations(report: DeepSearchReport, state: DeepSearchRunState) -> DeepSearchReport:
        valid_sources = {item.source_id for item in state.evidence}
        invalid = [item.source_id for item in report.citations if item.source_id not in valid_sources]
        if invalid:
            state.limitations.append("研究写作包含未验证来源引用，已从最终引用清单中排除。")
            report = report.model_copy(update={"citations": [item for item in report.citations if item.source_id in valid_sources]})
        return report

    @staticmethod
    def _evidence_only_report(
        state: DeepSearchRunState,
        primary_error: ToolExecutionError,
        retry_error: ToolExecutionError,
    ) -> DeepSearchReport:
        source_by_id = {source.source_id: source for source in state.sources}
        lines = [
            "# 研究证据包",
            "",
            "## 交付状态",
            "已根据通过定位验证的公开证据生成可引用研究证据包；模型综合写作已降级，不影响下列证据的真实性边界。",
            "",
            "## 已验证证据",
        ]
        citations: list[DeepSearchCitation] = []
        for index, item in enumerate(state.evidence[:24], start=1):
            source = source_by_id.get(item.source_id)
            question_scope = ", ".join(str(value + 1) for value in item.question_indexes) or "未映射问题"
            qualifier = f"（限定：{item.claim_qualifier}）" if item.claim_qualifier else ""
            source_line = f"[{item.source_id}]"
            if source is not None:
                source_line += f" {source.title} - {source.url}"
            lines.extend([
                f"### 证据 {index}",
                f"- 关联问题：{question_scope}",
                f"- 主张：{item.claim}{qualifier}",
                f"- 原文摘录：{item.quote}",
                f"- 来源：{source_line}",
            ])
            citations.append(DeepSearchCitation(sourceId=item.source_id, claim=item.claim))
        lines.extend(["", "## 覆盖与限制"])
        if state.review is not None:
            for item in state.review.coverage:
                lines.append(f"- 问题 {item.question_index + 1}：{item.status.value}。{item.rationale}")
        lines.extend(f"- {item}" for item in _unique(state.limitations)[:12])
        # 诊断只记录“已降级”，不把上游细节、prompt 或模型输出放入产物。
        lines.append("- 本次交付使用确定性证据整理；未将模型综合写作失败视为新的事实性限制。")
        return DeepSearchReport(
            executiveSummary="当前研究范围已终结，已生成基于已验证证据的可引用研究证据包。",
            answerMarkdown="\n".join(lines),
            citations=citations,
            limitations=_unique(state.limitations),
        )


def _trim_evidence(state: DeepSearchRunState, max_chars: int) -> list[dict[str, object]]:
    """在有限输入内轮转问题和来源，避免 Writer 系统性偏向最早收集的材料。"""
    remaining = max_chars
    selected: list[dict[str, object]] = []
    by_question: dict[int, list] = {}
    for item in state.evidence:
        for question_index in item.question_indexes or [-1]:
            by_question.setdefault(question_index, []).append(item)
    queues = [list(items) for _, items in sorted(by_question.items())]
    seen: set[str] = set()
    while queues and remaining > 300:
        next_queues: list[list] = []
        for queue in queues:
            if not queue:
                continue
            item = queue.pop(0)
            if item.evidence_id in seen:
                if queue:
                    next_queues.append(queue)
                continue
            data = item.model_dump(by_alias=True)
            quote = str(data.get("quote", ""))
            allocation = min(len(quote), max(180, remaining // max(1, len(queues))))
            data["quote"] = quote[:allocation]
            selected.append(data)
            seen.add(item.evidence_id)
            remaining -= len(str(data["quote"])) + len(str(data.get("claim", ""))) + 180
            if queue:
                next_queues.append(queue)
            if remaining <= 300:
                break
        queues = next_queues
    return selected


def _unique(items: list[str]) -> list[str]:
    return list(dict.fromkeys(item for item in items if item))
