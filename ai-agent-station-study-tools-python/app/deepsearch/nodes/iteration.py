"""迭代查询节点：将覆盖缺口变为受控且不重复的下一轮查询。"""

from app.deepsearch.models import DeepSearchRunState
from app.research.models import CoverageStatus, PlannedQuery, ResearchDimension


class IterationNode:
    """负责循环许可和查询去重，不直接调用模型或网络。"""

    @staticmethod
    def initial_queries(state: DeepSearchRunState) -> list[PlannedQuery]:
        assert state.plan is not None
        return IterationNode._accept_new(state, state.plan.queries)

    @staticmethod
    def next_queries(state: DeepSearchRunState) -> list[PlannedQuery]:
        review = state.review
        plan = state.plan
        if review is None or plan is None:
            state.stop_reason = "coverage_unavailable"
            return []
        if review.action != "supplement_search":
            # 模型的 stopReason 是面向用户的解释；运行状态必须使用稳定枚举，
            # 否则不同措辞会把完成研究误判为部分完成。
            # Coverage 模型的 finish 只是“不再建议补查”，不是事实上的研究充分。
            # 零条证据且搜索或抓取预算耗尽时，必须向上游暴露失败事实。
            if state.evidence and _all_questions_covered(review, len(plan.question_strategies)):
                state.stop_reason = "coverage_sufficient"
            elif state.evidence:
                state.stop_reason = "coverage_incomplete"
                state.limitations.append(
                    "已获得部分已核验证据，但仍有研究问题未达到 covered 状态，不能将本次研究标记为完整完成。"
                )
            elif state.budget.remaining_searches <= 0 or state.budget.remaining_fetches <= 0:
                state.stop_reason = "no_verified_evidence_budget_exhausted"
                state.limitations.append("未获得已核验证据，且剩余搜索或正文抓取预算不足以继续形成可验证结论。")
            else:
                state.stop_reason = "no_verified_evidence"
                state.limitations.append("未获得已核验证据，Coverage 审查也未提供可安全执行的补充检索。")
            return []
        if state.iteration_number >= state.max_iterations:
            state.stop_reason = "iteration_limit_reached"
            state.limitations.append("达到本次研究深度对应的最终轮次，剩余覆盖缺口已作为限制保留，停止继续检索。")
            return []
        gaps = sorted(review.gaps, key=lambda item: {"high": 0, "medium": 1, "low": 2}[item.priority.value])
        if not gaps:
            state.stop_reason = "missing_coverage_gap"
            state.limitations.append("覆盖审查没有给出带 gapId 的可执行补查缺口。")
            return []
        gap = gaps[0]
        query = " ".join(gap.followup_query.split())
        if not query:
            state.stop_reason = "missing_supplementary_query"
            state.limitations.append("覆盖审查没有给出可执行的补充查询。")
            return []
        normalized = " ".join(query.casefold().split())
        if normalized in state.query_fingerprints:
            state.stop_reason = "duplicate_supplementary_query"
            state.limitations.append("覆盖审查提出了与既有研究重复的查询，已拒绝重复检索。")
            return []
        if state.budget.remaining_searches <= 0 or state.budget.remaining_fetches <= 0:
            state.stop_reason = "research_budget_exhausted"
            state.limitations.append("研究预算不足以继续补足覆盖缺口。")
            return []
        question_indexes = [gap.question_index]
        dimension = next((item.research_dimensions[0] for item in plan.question_strategies
                          if item.question_index in question_indexes), ResearchDimension.DEFINITION)
        accepted = IterationNode._accept_new(state, [PlannedQuery(
            query=query,
            questionIndexes=question_indexes,
            researchDimension=dimension,
            sourceIntent=gap.evidence_needed,
            purpose=f"补足 Coverage gapId={gap.gap_id}：{gap.followup_query_rationale}",
        )])
        if not accepted and not state.stop_reason:
            state.stop_reason = "duplicate_supplementary_query"
        return accepted
    @staticmethod
    def _accept_new(state: DeepSearchRunState, queries: list[PlannedQuery]) -> list[PlannedQuery]:
        accepted: list[PlannedQuery] = []
        for item in queries:
            normalized = " ".join(item.query.casefold().split())
            if not normalized or normalized in state.query_fingerprints:
                if normalized:
                    state.limitations.append("覆盖审查提出了与既有研究重复的查询，已拒绝重复检索。")
                continue
            state.query_fingerprints.add(normalized)
            state.attempted_queries.append(item.query)
            accepted.append(item)
        return accepted


def _all_questions_covered(review, question_count: int) -> bool:
    """只有逐题 Coverage 都为 covered，才允许 Rich Tool 宣称研究充分完成。"""
    indexes = {item.question_index for item in review.coverage}
    return (
        len(review.coverage) == question_count
        and indexes == set(range(question_count))
        and all(item.status == CoverageStatus.COVERED for item in review.coverage)
    )
