"""跨工具的 OpenAI-compatible 对话连接与一次性补全客户端。

这里只拥有 HTTP 协议、鉴权、超时、重试和错误分类，不拥有任何工具的业务语义。
DeepSearch 的自动综合、web_fetch 的按问题提炼等能力通过它共用同一套受控实现，
错误码由 ``error_prefix`` 派生，调用方仍各自拥有对用户暴露的失败语义。
"""

from __future__ import annotations

import logging
from typing import Any, Mapping, Protocol

import httpx

from app.runtime.configuration import config_section
from app.runtime.errors import ToolExecutionError
from app.runtime.http_utils import safe_upstream_error_detail


class ChatCompletionSettings(Protocol):
    """一次性补全所需的最小连接与预算字段。"""

    model: str
    base_url: str
    api_key: str
    temperature: float
    max_output_tokens: int
    timeout_seconds: float
    max_retries: int


class OpenAiCompatibleChatClient:
    """发送单轮 chat/completions 请求；失败只暴露受控错误码与短摘要。"""

    def __init__(
        self,
        settings: ChatCompletionSettings,
        *,
        transport: httpx.BaseTransport | None = None,
        error_prefix: str = "llm",
        error_label: str = "模型",
        logger: logging.Logger | None = None,
    ) -> None:
        self._settings = settings
        self._transport = transport
        self._error_prefix = error_prefix
        self._error_label = error_label
        self._logger = logger or logging.getLogger(__name__)

    def complete(self, system_prompt: str, user_prompt: str) -> str:
        payload: dict[str, Any] = {
            "model": self._settings.model,
            "temperature": self._settings.temperature,
            "max_tokens": self._settings.max_output_tokens,
            "messages": ([{"role": "system", "content": system_prompt}] if system_prompt else [])
            + [{"role": "user", "content": user_prompt}],
        }
        timeout = httpx.Timeout(
            self._settings.timeout_seconds,
            connect=min(10.0, self._settings.timeout_seconds),
        )
        last_error: ToolExecutionError | None = None
        for attempt in range(self._settings.max_retries + 1):
            try:
                with httpx.Client(timeout=timeout, transport=self._transport) as client:
                    response = client.post(
                        self._endpoint(),
                        headers={"Authorization": f"Bearer {self._settings.api_key}"},
                        json=payload,
                    )
            except httpx.TimeoutException:
                last_error = ToolExecutionError(
                    self._code("timeout"),
                    f"{self._error_label}请求超时",
                    {"category": "timeout"},
                )
                self._logger.warning(
                    "%s attempt timed out, attempt=%s/%s",
                    self._error_prefix,
                    attempt + 1,
                    self._settings.max_retries + 1,
                )
                continue
            except httpx.TransportError:
                last_error = ToolExecutionError(
                    self._code("transport_error"),
                    f"{self._error_label}网络请求失败",
                    {"category": "transport_error"},
                )
                self._logger.warning(
                    "%s transport attempt failed, attempt=%s/%s",
                    self._error_prefix,
                    attempt + 1,
                    self._settings.max_retries + 1,
                )
                continue
            if response.status_code in {401, 403}:
                raise ToolExecutionError(
                    self._code("authentication_failed"),
                    f"{self._error_label}认证失败",
                    {"category": "authentication_failed"},
                )
            if response.status_code == 429 or response.status_code >= 500:
                last_error = ToolExecutionError(
                    self._code("upstream_unavailable"),
                    f"{self._error_label}上游暂不可用",
                    {"category": "upstream_unavailable"},
                )
                self._logger.warning(
                    "%s upstream unavailable, status=%s, attempt=%s/%s",
                    self._error_prefix,
                    response.status_code,
                    attempt + 1,
                    self._settings.max_retries + 1,
                )
                continue
            if response.is_error:
                detail = safe_upstream_error_detail(response)
                raise ToolExecutionError(
                    self._code("http_error"),
                    f"{self._error_label}返回 HTTP {response.status_code}" + (f"：{detail}" if detail else ""),
                    {"category": "http_error"},
                )
            try:
                content = response.json()["choices"][0]["message"]["content"]
            except (KeyError, IndexError, TypeError, ValueError) as exc:
                raise ToolExecutionError(
                    self._code("invalid_response"),
                    f"{self._error_label}没有返回有效内容",
                    {"category": "invalid_response"},
                ) from exc
            text = str(content or "").strip()
            if text:
                return text
            raise ToolExecutionError(
                self._code("empty_response"),
                f"{self._error_label}返回为空",
                {"category": "empty_response"},
            )
        raise last_error or ToolExecutionError(
            self._code("failed"),
            f"{self._error_label}未完成",
            {"category": "unknown"},
        )

    def _code(self, suffix: str) -> str:
        return f"{self._error_prefix}_{suffix}"

    def _endpoint(self) -> str:
        base = self._settings.base_url.rstrip("/")
        if base.endswith("/chat/completions"):
            return base
        if base.endswith("/v1"):
            return f"{base}/chat/completions"
        return f"{base}/v1/chat/completions"


def merged_configuration_sections(configuration: Mapping[str, Any], sections: tuple[str, ...]) -> dict[str, Any]:
    """按顺序合并配置段，后者覆盖前者。"""
    values: dict[str, Any] = {}
    for section in sections:
        values.update(config_section(configuration, section))
    return values
