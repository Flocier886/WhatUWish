"""证据落地节点：抓取来源并只接纳可定位 quote 的局部证据。"""

from app.deepsearch.models import DeepSearchRunState
from app.deepsearch.prompts import grounding_prompt, source_triage_prompt
from app.research.evidence_collection import EvidenceCollectionService


class GroundingNode:
    """调用内部证据层的选择/抓取/quote 验证，并以 evidenceId 去重累积。"""

    def run(self, evidence_service: EvidenceCollectionService, state: DeepSearchRunState, new_sources: list, *, before_side_effect=None, on_progress=None):
        """执行选源、抓取和 quote 验证，并返回可供编排层发事件的真实计数结果。"""
        if not new_sources or state.brief is None or state.plan is None:
            return None
        outcome = evidence_service.collect_evidence(
            state.brief, state.plan, state.budget, state.sources, state.fetched, state.limitations,
            selection_prompt=source_triage_prompt(), grounding_prompt=grounding_prompt(), before_side_effect=before_side_effect,
            on_progress=on_progress,
        )
        state.fetched = outcome.fetched
        known = {item.evidence_id for item in state.evidence}
        added = [item for item in outcome.evidence if item.evidence_id not in known]
        state.evidence.extend(added)
        outcome.evidence = added
        return outcome
