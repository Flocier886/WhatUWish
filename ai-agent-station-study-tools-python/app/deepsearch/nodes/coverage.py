"""覆盖审查节点：基于累计证据判断是否继续下一轮。"""

from app.deepsearch.models import DeepSearchRunState
from app.deepsearch.prompts import coverage_review_prompt, zero_evidence_recovery_prompt
from app.research.evidence_collection import EvidenceCollectionService


class CoverageNode:
    """只输出可验证的 coverage review；继续与停止由 IterationNode 执行。"""

    def run(self, evidence_service: EvidenceCollectionService, state: DeepSearchRunState) -> None:
        if state.brief is None or state.plan is None:
            return
        state.review = evidence_service.review_coverage(
            state.brief, state.plan, state.budget, state.evidence, state.limitations,
            # 零证据和“已有证据但覆盖不足”共享同一 schema，却有不同的研究判断重点。
            system_prompt=zero_evidence_recovery_prompt() if not state.evidence else coverage_review_prompt(),
        )
