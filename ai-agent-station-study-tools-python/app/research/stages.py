"""固定研究节点的模型调用、字段级 schema 修复和安全完成态 trace。"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from time import monotonic
from typing import Any, TypeVar

from pydantic import ValidationError

from app.research.llm_client import ResearchLlmClient
from app.research.models import ResearchLlmRequest, ResearchModel, ResearchTrace, ResearchTraceEntry
from app.research.schemas import PROMPT_VERSION, schema_repair_instruction
from app.runtime.errors import ToolExecutionError


ModelT = TypeVar("ModelT", bound=ResearchModel)
logger = logging.getLogger(__name__)


@dataclass
class ResearchStageRunner:
    """执行一次正常调用和至多一次结构修复，不负责网络、预算或 artifact 写入。

    它只记录完成态的安全事实。完整 prompt、模型原文和网页正文始终留在进程内，
    不能为了调试便利写进 `researchTrace`。
    """

    client: ResearchLlmClient
    max_calls: int
    trace_entries: list[ResearchTraceEntry] = field(default_factory=list)
    calls_used: int = 0

    def run(
        self,
        *,
        stage: str,
        schema_name: str,
        model_type: type[ModelT],
        payload: dict[str, Any],
        input_count: int = 0,
        system_prompt: str,
        timeout_seconds: float | None = None,
        max_retries: int | None = None,
        max_output_tokens: int | None = None,
    ) -> ModelT:
        """调用阶段模型并验证其内部协议；验证失败时只提供安全字段级修复指令。"""
        sequence = len(self.trace_entries) + 1
        phase_id = f"research.{stage}.{sequence}"
        internal_call_id = f"{phase_id}.call"
        started = monotonic()
        retry_count = 0
        last_error: ToolExecutionError | None = None
        repair_instruction: str | None = None

        for attempt in range(2):
            try:
                self._reserve_call()
                logger.info(
                    "DeepSearch LLM stage started: stage=%s sequence=%s schema=%s inputCount=%s call=%s/%s repairAttempt=%s",
                    stage,
                    sequence,
                    schema_name,
                    input_count,
                    self.calls_used,
                    self.max_calls,
                    attempt,
                )
                # payload 是 Python 已控制的研究状态。修复说明只列字段问题，不附带模型原文。
                request_payload = payload if repair_instruction is None else {**payload, "repairInstruction": repair_instruction}
                response = self.client.complete(
                    ResearchLlmRequest(
                        stage=stage,
                        system_prompt=system_prompt,
                        user_payload=request_payload,
                        responseSchemaName=schema_name,
                        timeoutSeconds=timeout_seconds,
                        maxRetries=max_retries,
                        maxOutputTokens=max_output_tokens,
                    )
                )
                result = model_type.model_validate(response.content)
                self._record(
                    phase_id=phase_id,
                    internal_call_id=internal_call_id,
                    sequence=sequence,
                    stage=stage,
                    status="success",
                    input_count=input_count,
                    output_count=_output_count(result),
                    model_alias=response.model_alias,
                    started=started,
                    retry_count=retry_count + getattr(response, "retry_count", 0),
                    validation=f"schema_valid:{PROMPT_VERSION}",
                )
                entry = self.trace_entries[-1]
                logger.info(
                    "DeepSearch LLM stage completed: stage=%s sequence=%s outputCount=%s durationMs=%s retryCount=%s model=%s",
                    stage,
                    sequence,
                    entry.output_count,
                    entry.duration_ms,
                    entry.retry_count,
                    entry.model_alias,
                )
                return result
            except ValidationError as exc:
                last_error = ToolExecutionError("research_llm_response_invalid", "研究模型返回的结构不符合阶段 schema")
                field_errors = _safe_field_errors(exc)
                logger.warning(
                    "DeepSearch LLM stage schema validation failed: stage=%s sequence=%s attempt=%s fieldErrors=%s",
                    stage,
                    sequence,
                    attempt + 1,
                    field_errors,
                )
                repair_instruction = schema_repair_instruction(stage, field_errors)
                retry_count = attempt + 1
            except ToolExecutionError as exc:
                last_error = exc
                logger.warning(
                    "DeepSearch LLM stage failed: stage=%s sequence=%s attempt=%s errorCode=%s messageLength=%s diagnostics=%s",
                    stage,
                    sequence,
                    attempt + 1,
                    exc.error_code,
                    len(exc.error_message),
                    exc.diagnostics,
                )
                if exc.error_code != "research_llm_response_invalid":
                    break
                # 客户端 JSON 解析失败没有可安全归因的字段，仍使用泛化但阶段专属的修复提示。
                repair_instruction = schema_repair_instruction(stage, ["response: invalid_json_or_schema"])
                retry_count = attempt + 1

        assert last_error is not None
        self._record(
            phase_id=phase_id,
            internal_call_id=internal_call_id,
            sequence=sequence,
            stage=stage,
            status="failed",
            input_count=input_count,
            output_count=0,
            model_alias=None,
            started=started,
            retry_count=retry_count,
            validation="schema_invalid" if last_error.error_code == "research_llm_response_invalid" else "request_failed",
            error_code=last_error.error_code,
            error_summary=last_error.error_message,
        )
        raise last_error

    def trace(self) -> ResearchTrace:
        """返回可由 Java ledger/replay 安全消费的完成态阶段事实。"""
        return ResearchTrace(phases=list(self.trace_entries))

    def skip(self, *, stage: str, reason: str, input_count: int = 0) -> None:
        """记录确定性跳过，避免前端或回放误以为阶段遗漏。"""
        sequence = len(self.trace_entries) + 1
        phase_id = f"research.{stage}.{sequence}"
        self.trace_entries.append(
            ResearchTraceEntry(
                phaseId=phase_id,
                internalCallId=f"{phase_id}.call",
                sequence=sequence,
                stage=stage,
                status="skipped",
                inputCount=input_count,
                outputCount=0,
                durationMs=0,
                retryCount=0,
                validation=reason[:120],
            )
        )
        logger.info(
            "DeepSearch LLM stage skipped: stage=%s sequence=%s reason=%s inputCount=%s",
            stage,
            sequence,
            reason,
            input_count,
        )

    def _reserve_call(self) -> None:
        if self.calls_used >= self.max_calls:
            raise ToolExecutionError("research_llm_request_failed", "研究模型调用次数已达到本次运行上限")
        self.calls_used += 1

    def _record(
        self,
        *,
        phase_id: str,
        internal_call_id: str,
        sequence: int,
        stage: str,
        status: str,
        input_count: int,
        output_count: int,
        model_alias: str | None,
        started: float,
        retry_count: int,
        validation: str,
        error_code: str | None = None,
        error_summary: str | None = None,
    ) -> None:
        self.trace_entries.append(
            ResearchTraceEntry(
                phaseId=phase_id,
                internalCallId=internal_call_id,
                sequence=sequence,
                stage=stage,
                status=status,
                inputCount=input_count,
                outputCount=output_count,
                modelAlias=model_alias,
                durationMs=max(0, round((monotonic() - started) * 1000)),
                retryCount=retry_count,
                validation=validation,
                errorCode=error_code,
                errorSummary=_safe_summary(error_summary),
            )
        )


def _safe_field_errors(error: ValidationError) -> list[str]:
    """把 Pydantic 错误压缩为字段路径和错误类型，避免 `input` 原文进入修复请求。"""
    result: list[str] = []
    for item in error.errors()[:6]:
        location = ".".join(str(part) for part in item.get("loc", ("response",)))
        error_type = str(item.get("type", "invalid"))
        result.append(f"{location}: {error_type}")
    return result


def _output_count(model: ResearchModel) -> int:
    """统一记录主要集合输出数量，供 trace 展示而非质量评分使用。"""
    for field_name in ("queries", "selected_sources", "evidence", "coverage"):
        value = getattr(model, field_name, None)
        if isinstance(value, list):
            return len(value)
    return 1


def _safe_summary(value: str | None) -> str | None:
    if not value:
        return None
    return " ".join(value.split())[:300]
