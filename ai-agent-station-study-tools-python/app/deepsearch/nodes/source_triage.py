"""检索与来源筛选节点：只产生可抓取的来源，不生成最终结论。"""

from app.deepsearch.models import DeepSearchRunState
from app.research.models import PlannedQuery
from app.research.evidence_collection import EvidenceCollectionService


class SourceTriageNode:
    """复用已验证的 provider、安全 URL 和来源选择规则，并合并跨轮来源。"""

    def run(
        self,
        evidence_service: EvidenceCollectionService,
        state: DeepSearchRunState,
        queries: list[PlannedQuery],
        *,
        before_side_effect=None,
    ) -> list:
        candidates = evidence_service.search_sources(
            queries,
            state.budget,
            state.limitations,
            before_side_effect=before_side_effect,
        )
        known = {item.url for item in state.sources}
        added = [item for item in candidates if item.url not in known]
        state.sources.extend(added)
        return added
