"""研究初始化节点：确定任务边界和第一轮查询计划。"""

from app.deepsearch.models import DeepSearchRunState
from app.deepsearch.prompts import planner_prompt, planner_repair_prompt
from app.research.evidence_collection import EvidenceCollectionService


class PlannerNode:
    """只负责创建 brief/plan；不搜索、不抓取、不写报告。"""

    def run(self, evidence_service: EvidenceCollectionService, state: DeepSearchRunState) -> None:
        state.brief = evidence_service.build_brief(state.request_for_evidence, state.budget)
        state.plan = evidence_service.plan_research(
            state.request_for_evidence, state.brief, state.budget, state.limitations,
            system_prompt=planner_prompt(), repair_prompt=planner_repair_prompt(),
        )
