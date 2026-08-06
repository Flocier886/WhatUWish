import json
import logging

import httpx
import pytest

from app.research.llm_client import OpenAiCompatibleResearchLlmClient
from app.research.models import ResearchLlmRequest, ResearchPlan
from app.deepsearch.prompts import coverage_review_prompt, grounding_prompt, planner_prompt, source_triage_prompt, writer_prompt
from app.research.schemas import SCHEMAS, compile_openai_strict_schema, schema_repair_instruction
from app.research.settings import ResearchRuntimeSettings
from app.research.stages import ResearchStageRunner
from app.runtime.errors import ToolExecutionError


def configured_settings() -> ResearchRuntimeSettings:
    return ResearchRuntimeSettings(provider="openai-compatible", model="research-test-model", base_url="https://llm.example/v1", api_key="test-secret")


def v2_plan() -> dict:
    return {"schemaVersion": "ResearchPlan.v2", "questionStrategies": [{"questionIndex": 0, "informationNeed": "need", "researchDimensions": ["definition"], "preferredEvidenceTypes": ["official_documentation"], "freshnessNeed": "unspecified"}], "queries": [{"query": "agent observation", "questionIndexes": [0], "researchDimension": "definition", "sourceIntent": "official_documentation", "purpose": "need definition"}]}


def test_settings_prefers_research_variables_and_keeps_secret_out_of_safe_metadata():
    settings = ResearchRuntimeSettings.from_environment({"RESEARCH_LLM_PROVIDER": "openai-compatible", "RESEARCH_LLM_MODEL": "research-model", "RESEARCH_LLM_BASE_URL": "https://llm.example/v1", "RESEARCH_LLM_API_KEY": "secret-value", "RESEARCH_MAX_ITERATIONS": "2"})
    assert settings.model == "research-model"
    assert settings.max_research_iterations == 2
    assert "secret-value" not in json.dumps(settings.safe_metadata())


def test_deepsearch_prompts_contain_full_method_contract_for_every_stage():
    for prompt in (planner_prompt(), source_triage_prompt(), grounding_prompt(), coverage_review_prompt(), writer_prompt()):
        for heading in ("系统边界", "本节点唯一任务", "输入字段语义", "研究方法", "质量门槛与反例", "严格输出契约", "提交前自检"):
            assert heading in prompt
    assert "互补" in planner_prompt()
    assert "provider rank" in source_triage_prompt().casefold()
    assert "同一个 source" in grounding_prompt()
    assert "边际价值" in coverage_review_prompt()


def test_schema_repair_is_field_level_and_never_echoes_raw_content():
    instruction = schema_repair_instruction("ground", ["evidence.0.quote: missing", "sourceId: invalid"])
    assert "evidence.0.quote" in instruction
    assert "网页正文" not in instruction
    assert "完整 prompt" not in instruction


def test_openai_strict_schema_compiler_normalizes_every_registered_stage_without_mutating_internal_schema():
    original = SCHEMAS["ground"]["schema"]

    def assert_strict_objects(node):
        if isinstance(node, list):
            for item in node:
                assert_strict_objects(item)
            return
        if not isinstance(node, dict):
            return
        properties = node.get("properties")
        if isinstance(properties, dict):
            assert node["required"] == list(properties.keys())
            assert node["additionalProperties"] is False
        for child in node.values():
            assert_strict_objects(child)

    for stage, definition in SCHEMAS.items():
        wire_name, transport_schema = compile_openai_strict_schema(definition["name"], definition["schema"])
        assert wire_name.replace("_", "")
        assert "." not in wire_name
        assert_strict_objects(transport_schema)
        assert '"default"' not in json.dumps(transport_schema)

    assert "claimQualifier" not in original["$defs"]["EvidenceMappingItem"]["required"]
    _, transport_schema = compile_openai_strict_schema(SCHEMAS["ground"]["name"], original)
    qualifier_schema = transport_schema["$defs"]["EvidenceMappingItem"]["properties"]["claimQualifier"]
    assert {item.get("type") for item in qualifier_schema["anyOf"]} == {"string", "null"}
    _, writer_schema = compile_openai_strict_schema(SCHEMAS["write"]["name"], SCHEMAS["write"]["schema"])
    assert writer_schema["properties"]["schemaVersion"] == {"const": "DeepSearchReport.v1", "type": "string"}


def test_openai_compatible_client_requests_strict_v2_schema_and_parses_json():
    def handler(request: httpx.Request) -> httpx.Response:
        payload = json.loads(request.content)
        assert payload["response_format"]["json_schema"]["name"] == "ResearchPlan_v2"
        assert payload["response_format"]["json_schema"]["schema"]["additionalProperties"] is False
        assert request.headers["authorization"] == "Bearer test-secret"
        return httpx.Response(200, json={"model": "research-test-model", "choices": [{"message": {"content": json.dumps(v2_plan())}}]})

    client = OpenAiCompatibleResearchLlmClient(configured_settings(), transport=httpx.MockTransport(handler))
    response = client.complete(ResearchLlmRequest(stage="plan", system_prompt="private prompt", user_payload={"topic": "agent"}, responseSchemaName="ResearchPlan.v2"))
    assert response.content["schemaVersion"] == "ResearchPlan.v2"


def test_openai_compatible_client_retries_rate_limit_once_and_never_retries_authentication():
    attempts = 0
    def retry_handler(_request: httpx.Request) -> httpx.Response:
        nonlocal attempts
        attempts += 1
        return httpx.Response(429) if attempts == 1 else httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(v2_plan())}}]})

    response = OpenAiCompatibleResearchLlmClient(configured_settings(), transport=httpx.MockTransport(retry_handler)).complete(ResearchLlmRequest(stage="plan", system_prompt="private", user_payload={}, responseSchemaName="ResearchPlan.v2"))
    assert attempts == 2 and response.retry_count == 1
    client = OpenAiCompatibleResearchLlmClient(configured_settings(), transport=httpx.MockTransport(lambda _request: httpx.Response(401)))
    with pytest.raises(ToolExecutionError) as error:
        client.complete(ResearchLlmRequest(stage="plan", system_prompt="private", user_payload={}, responseSchemaName="ResearchPlan.v2"))
    assert error.value.error_code == "research_llm_request_failed"


def test_openai_compatible_client_keeps_a_short_redacted_client_error_reason():
    client = OpenAiCompatibleResearchLlmClient(
        configured_settings(),
        transport=httpx.MockTransport(
            lambda _request: httpx.Response(400, json={"error": {"message": "response_format json_schema is not supported; api-key=private"}})
        ),
    )

    with pytest.raises(ToolExecutionError) as error:
        client.complete(ResearchLlmRequest(stage="plan", system_prompt="private", user_payload={}, responseSchemaName="ResearchPlan.v2"))

    assert "json_schema" in error.value.error_message
    assert "private" not in error.value.error_message


def test_openai_compatible_client_returns_safe_diagnostics_after_retryable_timeout_is_exhausted():
    """诊断必须帮助定位临时上游失败，但不得回传请求体、prompt 或密钥。"""
    settings = ResearchRuntimeSettings(
        provider="openai-compatible", model="research-test-model", base_url="https://llm.example/v1",
        api_key="test-secret", max_retries=1,
    )
    attempts = 0

    def timeout_handler(_request: httpx.Request) -> httpx.Response:
        nonlocal attempts
        attempts += 1
        raise httpx.ReadTimeout("upstream timeout")

    client = OpenAiCompatibleResearchLlmClient(settings, transport=httpx.MockTransport(timeout_handler))
    with pytest.raises(ToolExecutionError) as error:
        client.complete(ResearchLlmRequest(stage="plan", system_prompt="private prompt", user_payload={}, responseSchemaName="ResearchPlan.v2"))

    assert attempts == 2
    assert error.value.diagnostics == {"category": "timeout", "retryCount": 1, "retryExhausted": True}
    assert "test-secret" not in json.dumps(error.value.diagnostics)


def test_stage_runner_repairs_one_invalid_schema_without_recording_raw_response():
    class StubClient:
        def __init__(self): self.calls = 0
        def complete(self, _request):
            self.calls += 1
            content = {"wrong": "shape"} if self.calls == 1 else v2_plan()
            return type("Response", (), {"content": content, "model_alias": "test-model", "retry_count": 0})()

    runner = ResearchStageRunner(client=StubClient(), max_calls=2)
    result = runner.run(stage="plan", schema_name="ResearchPlan.v2", model_type=ResearchPlan, payload={"researchBrief": {}}, system_prompt="test")
    assert result.queries[0].query == "agent observation"
    trace = json.dumps(runner.trace().model_dump(by_alias=True))
    assert "wrong" not in trace
    assert "deepsearch-method.v1" in trace


def test_stage_runner_logs_safe_diagnostics_without_prompt_or_raw_response(caplog):
    class StubClient:
        def complete(self, _request):
            return type("Response", (), {"content": v2_plan(), "model_alias": "test-model", "retry_count": 0})()

    caplog.set_level(logging.INFO, logger="app.research.stages")
    runner = ResearchStageRunner(client=StubClient(), max_calls=1)
    runner.run(
        stage="plan",
        schema_name="ResearchPlan.v2",
        model_type=ResearchPlan,
        payload={"topic": "private-user-topic"},
        system_prompt="private-system-prompt",
    )

    assert "DeepSearch LLM stage started" in caplog.text
    assert "DeepSearch LLM stage completed" in caplog.text
    assert "private-user-topic" not in caplog.text
    assert "private-system-prompt" not in caplog.text


def test_stage_runner_records_failure_when_call_budget_blocks_schema_repair():
    class InvalidClient:
        def complete(self, _request): return type("Response", (), {"content": {"wrong": "shape"}, "model_alias": "test-model", "retry_count": 0})()
    runner = ResearchStageRunner(client=InvalidClient(), max_calls=1)
    with pytest.raises(ToolExecutionError) as error:
        runner.run(stage="plan", schema_name="ResearchPlan.v2", model_type=ResearchPlan, payload={}, system_prompt="test")
    assert error.value.error_code == "research_llm_request_failed"
    assert runner.trace().phases[0].status == "failed"
