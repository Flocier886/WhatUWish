"""最小 OpenAI-compatible LLM Client；只为研究状态机提供结构化决定。"""

from __future__ import annotations

import json
import re
from typing import Any, Protocol

import httpx

from app.research.models import ResearchLlmRequest, ResearchLlmResponse
from app.research.schemas import SCHEMAS, compile_openai_strict_schema
from app.research.settings import ResearchRuntimeSettings
from app.runtime.errors import ToolExecutionError


class ResearchLlmClient(Protocol):
    """研究工作流所需的最小模型能力，不绑定某个 Agent 框架。"""

    def complete(self, request: ResearchLlmRequest) -> ResearchLlmResponse:
        """执行一个受控阶段并只返回已解析的 JSON 对象。"""


class OpenAiCompatibleResearchLlmClient:
    """将研究节点请求适配为 OpenAI-compatible JSON Schema 调用。"""

    def __init__(self, settings: ResearchRuntimeSettings, transport: httpx.BaseTransport | None = None) -> None:
        self._settings = settings
        self._transport = transport

    def complete(self, request: ResearchLlmRequest) -> ResearchLlmResponse:
        """调用单个研究阶段并只返回已解析 JSON，失败时给出不含敏感内容的稳定错误。"""
        schema = SCHEMAS.get(request.stage)
        if schema is None or schema["name"] != request.response_schema_name:
            raise ToolExecutionError("research_llm_response_invalid", "研究模型阶段 schema 配置无效")
        transport_schema_name, transport_schema = compile_openai_strict_schema(schema["name"], schema["schema"])
        payload = {
            "model": self._settings.model,
            "temperature": self._settings.temperature,
            "max_tokens": request.max_output_tokens or self._settings.max_output_tokens,
            "response_format": {
                "type": "json_schema",
                "json_schema": {
                    "name": transport_schema_name,
                    "strict": True,
                    "schema": transport_schema,
                },
            },
            "messages": [
                {"role": "system", "content": request.system_prompt},
                {"role": "user", "content": json.dumps(request.user_payload, ensure_ascii=False, separators=(",", ":"))},
            ],
        }
        response, retry_count = self._post_with_retry(
            payload,
            timeout_seconds=request.timeout_seconds or self._settings.timeout_seconds,
            max_retries=request.max_retries if request.max_retries is not None else self._settings.max_retries,
        )
        try:
            body = response.json()
            content = body["choices"][0]["message"]["content"]
            parsed = content if isinstance(content, dict) else json.loads(content)
        except (KeyError, IndexError, TypeError, ValueError, json.JSONDecodeError) as exc:
            raise ToolExecutionError("research_llm_response_invalid", "研究模型没有返回有效 JSON 结构") from exc
        if not isinstance(parsed, dict):
            raise ToolExecutionError("research_llm_response_invalid", "研究模型响应必须是 JSON 对象")
        model_alias = str(body.get("model") or self._settings.model)
        return ResearchLlmResponse(content=parsed, modelAlias=model_alias, retryCount=retry_count)

    def _post_with_retry(self, payload: dict[str, Any], *, timeout_seconds: float, max_retries: int) -> tuple[httpx.Response, int]:
        """只对临时网络、限流和服务端错误重试；认证错误必须立即结束。"""
        timeout = httpx.Timeout(timeout_seconds, connect=min(10.0, timeout_seconds))
        last_error: ToolExecutionError | None = None
        for attempt in range(max_retries + 1):
            try:
                with httpx.Client(timeout=timeout, transport=self._transport) as client:
                    response = client.post(
                        self._endpoint(),
                        headers={"Authorization": f"Bearer {self._settings.api_key}", "Content-Type": "application/json"},
                        json=payload,
                    )
            except httpx.TimeoutException:
                last_error = ToolExecutionError(
                    "research_llm_request_failed", "研究模型请求超时", {"category": "timeout"}
                )
                continue
            except httpx.HTTPError:
                last_error = ToolExecutionError(
                    "research_llm_request_failed", "研究模型请求失败", {"category": "transport_error"}
                )
                continue
            if response.status_code in {401, 403}:
                raise ToolExecutionError(
                    "research_llm_request_failed", "研究模型认证失败",
                    {"category": "authentication_failed", "httpStatus": response.status_code, "retryExhausted": False},
                )
            if response.status_code == 429:
                last_error = ToolExecutionError(
                    "research_llm_request_failed", "研究模型请求被限流", {"category": "rate_limited", "httpStatus": 429}
                )
                continue
            if response.is_error:
                if response.status_code >= 500:
                    last_error = ToolExecutionError(
                        "research_llm_request_failed", f"研究模型返回 HTTP {response.status_code}",
                        {"category": "upstream_server_error", "httpStatus": response.status_code},
                    )
                    continue
                detail = _safe_upstream_error_detail(response)
                suffix = f"：{detail}" if detail else ""
                raise ToolExecutionError(
                    "research_llm_request_failed", f"研究模型返回 HTTP {response.status_code}{suffix}",
                    {"category": "request_rejected", "httpStatus": response.status_code, "retryExhausted": False},
                )
            return response, attempt
        assert last_error is not None
        last_error.diagnostics.update({"retryCount": max_retries, "retryExhausted": True})
        raise last_error

    def _endpoint(self) -> str:
        """兼容传入 API 根路径、/v1 路径或完整 chat/completions 路径。"""
        base = self._settings.base_url.rstrip("/")
        if base.endswith("/chat/completions"):
            return base
        if base.endswith("/v1"):
            return f"{base}/chat/completions"
        return f"{base}/v1/chat/completions"


def _safe_upstream_error_detail(response: httpx.Response) -> str | None:
    """提取上游拒绝原因的最小摘要，避免把请求体、认证信息或 HTML 原文暴露出去。"""
    try:
        payload = response.json()
    except ValueError:
        return None
    if not isinstance(payload, dict):
        return None
    error = payload.get("error")
    candidates = (
        error.get("message") if isinstance(error, dict) else None,
        error.get("code") if isinstance(error, dict) else None,
        payload.get("message"),
    )
    for candidate in candidates:
        text = " ".join(str(candidate or "").split())
        if not text:
            continue
        # 上游错误通常不携带密钥，但仍做防御性脱敏，且严格限制长度。
        text = re.sub(r"(?i)(bearer\s+)[^\s,;]+", r"\1***", text)
        text = re.sub(r"(?i)(api[_-]?key\s*[:=]\s*)[^\s,;]+", r"\1***", text)
        return text[:240]
    return None
