"""Python 调研运行时的统一部署配置，不读取 Java 配置或工具请求中的凭证。"""

from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Any, Mapping

from app.runtime.configuration import config_section, load_application_configuration
from app.runtime.errors import ToolExecutionError


DEFAULT_TIMEOUT_SECONDS = 30.0
DEFAULT_MAX_RETRIES = 1
DEFAULT_TEMPERATURE = 0.0
DEFAULT_MAX_OUTPUT_TOKENS = 1400
# deep 模式最坏路径为：一次计划 + 三轮(选源、核验、Coverage) + 一次证据包写作，共 11 次。
# 默认保留一个受控修复余量，避免质量优先的第三轮在写作前被错误截断。
DEFAULT_MAX_CALLS_PER_RUN = 24
DEFAULT_MAX_CONTEXT_CHARS = 20_000
DEFAULT_MAX_RESEARCH_ITERATIONS = 3
DEFAULT_MAX_SEARCHES = 12
DEFAULT_MAX_RESULTS_PER_SEARCH = 12
DEFAULT_MAX_FETCHES = 10
DEFAULT_SEARCH_CONCURRENCY = 5
DEFAULT_FETCH_CONCURRENCY = 4
DEFAULT_WRITER_TIMEOUT_SECONDS = 120.0
DEFAULT_WRITER_MAX_RETRIES = 2
DEFAULT_WRITER_MAX_OUTPUT_TOKENS = 3200
DEFAULT_WRITER_PRIMARY_INPUT_CHARS = 36_000
DEFAULT_WRITER_RETRY_INPUT_CHARS = 16_000


@dataclass(frozen=True)
class ResearchWriterSettings:
    """最终研究交付的专属模型执行预算。

    Writer 的输入和输出远大于规划、选源、覆盖审查。它不能再隐式继承普通节点的短时限，
    但所有值仍由这一处统一限制，避免工具为了质量进入无界重试或无界上下文。
    """

    timeout_seconds: float = DEFAULT_WRITER_TIMEOUT_SECONDS
    max_retries: int = DEFAULT_WRITER_MAX_RETRIES
    max_output_tokens: int = DEFAULT_WRITER_MAX_OUTPUT_TOKENS
    primary_input_chars: int = DEFAULT_WRITER_PRIMARY_INPUT_CHARS
    retry_input_chars: int = DEFAULT_WRITER_RETRY_INPUT_CHARS


@dataclass(frozen=True)
class ResearchRuntimeSettings:
    """调研能力的上位运行配置。

    该对象统一管理调研工作流所需的模型连接、调用/上下文预算和循环硬上限。
    ``deepsearch`` 只定义 quick/standard/deep 的产品策略，不能再建立第二个
    环境配置层；后续其他调研型 Rich Tool 也应复用这里的通用安全上限。
    """
    provider: str
    model: str
    base_url: str
    api_key: str
    timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS
    max_retries: int = DEFAULT_MAX_RETRIES
    temperature: float = DEFAULT_TEMPERATURE
    max_output_tokens: int = DEFAULT_MAX_OUTPUT_TOKENS
    max_calls_per_run: int = DEFAULT_MAX_CALLS_PER_RUN
    max_context_chars: int = DEFAULT_MAX_CONTEXT_CHARS
    max_research_iterations: int = DEFAULT_MAX_RESEARCH_ITERATIONS
    max_searches: int = DEFAULT_MAX_SEARCHES
    max_results_per_search: int = DEFAULT_MAX_RESULTS_PER_SEARCH
    max_fetches: int = DEFAULT_MAX_FETCHES
    search_concurrency: int = DEFAULT_SEARCH_CONCURRENCY
    fetch_concurrency: int = DEFAULT_FETCH_CONCURRENCY
    writer: ResearchWriterSettings = ResearchWriterSettings()

    @classmethod
    def load(cls) -> "ResearchRuntimeSettings":
        """从 YAML 配置及部署环境变量读取生产运行配置。"""
        return cls.from_configuration(load_application_configuration())

    @classmethod
    def from_configuration(cls, configuration: Mapping[str, Any]) -> "ResearchRuntimeSettings":
        """从合并后的 ``research-runtime`` 段构建运行配置。"""
        runtime = config_section(configuration, "research-runtime")
        return cls._from_values(runtime, fallback={})

    @classmethod
    def from_environment(cls, environ: Mapping[str, str] | None = None) -> "ResearchRuntimeSettings":
        """旧的纯环境变量入口，仅保留给部署兼容和隔离测试。"""
        env = environ if environ is not None else os.environ
        values = {
            "provider": env.get("RESEARCH_LLM_PROVIDER", env.get("OPENAI_PROVIDER", "openai-compatible")),
            "model": env.get("RESEARCH_LLM_MODEL", env.get("OPENAI_MODEL", "")),
            "api-base": env.get("RESEARCH_LLM_BASE_URL", env.get("OPENAI_BASE_URL", "")),
            "api-key": env.get("RESEARCH_LLM_API_KEY", env.get("OPENAI_API_KEY", "")),
            "timeout-seconds": env.get("RESEARCH_LLM_TIMEOUT_SECONDS", DEFAULT_TIMEOUT_SECONDS),
            "max-retries": env.get("RESEARCH_LLM_MAX_RETRIES", DEFAULT_MAX_RETRIES),
            "temperature": env.get("RESEARCH_LLM_TEMPERATURE", DEFAULT_TEMPERATURE),
            "max-output-tokens": env.get("RESEARCH_LLM_MAX_OUTPUT_TOKENS", DEFAULT_MAX_OUTPUT_TOKENS),
            "max-calls-per-run": env.get("RESEARCH_LLM_MAX_CALLS_PER_RUN", DEFAULT_MAX_CALLS_PER_RUN),
            "max-context-chars": env.get("RESEARCH_LLM_MAX_CONTEXT_CHARS", DEFAULT_MAX_CONTEXT_CHARS),
            "max-iterations": env.get("RESEARCH_MAX_ITERATIONS", DEFAULT_MAX_RESEARCH_ITERATIONS),
            "max-searches": env.get("RESEARCH_MAX_SEARCHES", DEFAULT_MAX_SEARCHES),
            "max-results-per-search": env.get("RESEARCH_MAX_RESULTS_PER_SEARCH", DEFAULT_MAX_RESULTS_PER_SEARCH),
            "max-fetches": env.get("RESEARCH_MAX_FETCHES", DEFAULT_MAX_FETCHES),
            "search-concurrency": env.get("RESEARCH_SEARCH_CONCURRENCY", DEFAULT_SEARCH_CONCURRENCY),
            "fetch-concurrency": env.get("RESEARCH_FETCH_CONCURRENCY", DEFAULT_FETCH_CONCURRENCY),
        }
        return cls._from_values(values, fallback={})

    @classmethod
    def _from_values(cls, values: Mapping[str, Any], fallback: Mapping[str, Any]) -> "ResearchRuntimeSettings":
        def value(name: str, default: str = "") -> str:
            raw = values.get(name, fallback.get(name, default))
            return str(raw if raw is not None else "").strip() or default

        provider = value("provider", "openai-compatible").lower()
        model = value("model")
        base_url = value("api-base")
        api_key = value("api-key")
        if not model or not base_url or not api_key:
            raise ToolExecutionError(
                "research_llm_not_configured",
                "研究模型未配置，请在 config/application.local.yaml 的 research-runtime 段设置 model、api-base 和 api-key。",
            )
        if provider not in {"openai-compatible", "openai"}:
            raise ToolExecutionError("research_llm_not_configured", f"不支持的研究模型 Provider: {provider}")
        return cls(
            provider=provider,
            model=model,
            base_url=base_url.rstrip("/"),
            api_key=api_key,
            timeout_seconds=_float(values, "timeout-seconds", DEFAULT_TIMEOUT_SECONDS, minimum=1.0, maximum=120.0),
            max_retries=_integer(values, "max-retries", DEFAULT_MAX_RETRIES, minimum=0, maximum=3),
            temperature=_float(values, "temperature", DEFAULT_TEMPERATURE, minimum=0.0, maximum=1.0),
            max_output_tokens=_integer(values, "max-output-tokens", DEFAULT_MAX_OUTPUT_TOKENS, minimum=128, maximum=4096),
            max_calls_per_run=_integer(values, "max-calls-per-run", DEFAULT_MAX_CALLS_PER_RUN, minimum=1, maximum=24),
            max_context_chars=_integer(values, "max-context-chars", DEFAULT_MAX_CONTEXT_CHARS, minimum=1000, maximum=100_000),
            max_research_iterations=_integer(
                values, "max-iterations", DEFAULT_MAX_RESEARCH_ITERATIONS, minimum=1, maximum=3
            ),
            max_searches=_integer(values, "max-searches", DEFAULT_MAX_SEARCHES, minimum=1, maximum=12),
            max_results_per_search=_integer(
                values, "max-results-per-search", DEFAULT_MAX_RESULTS_PER_SEARCH, minimum=1, maximum=12
            ),
            max_fetches=_integer(values, "max-fetches", DEFAULT_MAX_FETCHES, minimum=0, maximum=10),
            search_concurrency=_integer(
                values, "search-concurrency", DEFAULT_SEARCH_CONCURRENCY, minimum=1, maximum=8
            ),
            fetch_concurrency=_integer(
                values, "fetch-concurrency", DEFAULT_FETCH_CONCURRENCY, minimum=1, maximum=8
            ),
            writer=_writer_settings(values.get("writer"), fallback.get("writer")),
        )

    def safe_metadata(self) -> dict[str, object]:
        return {"provider": self.provider, "modelAlias": self.model, "configured": True}


def _integer(values: Mapping[str, Any], name: str, default: int, *, minimum: int, maximum: int) -> int:
    raw = str(values.get(name, default)).strip()
    try:
        value = int(raw)
    except ValueError as exc:
        raise ToolExecutionError("research_llm_not_configured", f"{name} 必须是整数") from exc
    if not minimum <= value <= maximum:
        raise ToolExecutionError("research_llm_not_configured", f"{name} 必须在 {minimum} 到 {maximum} 之间")
    return value


def _float(values: Mapping[str, Any], name: str, default: float, *, minimum: float, maximum: float) -> float:
    raw = str(values.get(name, default)).strip()
    try:
        value = float(raw)
    except ValueError as exc:
        raise ToolExecutionError("research_llm_not_configured", f"{name} 必须是数字") from exc
    if not minimum <= value <= maximum:
        raise ToolExecutionError("research_llm_not_configured", f"{name} 必须在 {minimum} 到 {maximum} 之间")
    return value


def _writer_settings(raw: Any, fallback: Any) -> ResearchWriterSettings:
    """解析 ``research-runtime.writer``，不允许调用方请求临时放大 Writer 预算。"""
    values = raw if isinstance(raw, Mapping) else fallback if isinstance(fallback, Mapping) else {}
    return ResearchWriterSettings(
        timeout_seconds=_float(values, "timeout-seconds", DEFAULT_WRITER_TIMEOUT_SECONDS, minimum=30.0, maximum=300.0),
        max_retries=_integer(values, "max-retries", DEFAULT_WRITER_MAX_RETRIES, minimum=0, maximum=3),
        max_output_tokens=_integer(values, "max-output-tokens", DEFAULT_WRITER_MAX_OUTPUT_TOKENS, minimum=512, maximum=8192),
        primary_input_chars=_integer(values, "primary-input-chars", DEFAULT_WRITER_PRIMARY_INPUT_CHARS, minimum=4_000, maximum=80_000),
        retry_input_chars=_integer(values, "retry-input-chars", DEFAULT_WRITER_RETRY_INPUT_CHARS, minimum=2_000, maximum=40_000),
    )
