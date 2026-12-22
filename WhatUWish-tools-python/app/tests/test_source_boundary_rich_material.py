"""KI-SEC-002：rich/material 外部抓取工具（template_filler / docgen 远程图片）的来源边界回归。"""

from __future__ import annotations

import asyncio

import httpx
import pytest

from app.main import app
from app.runtime.models import ToolContext
from app.tool.material.service import execute_material
from app.tool.source_boundary import (
    BLOCKED_FOR_LOCAL_FILE,
    EXTERNAL_SUBSTITUTION_BLOCKED_CODE,
    SourceBoundaryBlockedError,
    policy_scope,
)
from app.tool.web.web_security import SafeWebFetcher

BLOCKED_TOOLS = [
    "web_search", "web_fetch", "deep_search_tool", "bash", "code_execution",
    "code_interpreter", "host_cli", "browser", "agent_browser",
]


def _policy_context() -> ToolContext:
    return ToolContext(
        sessionId="session-policy",
        runId="run-policy",
        requestId="request-policy",
        toolCallId="call-policy",
        externalSourcePolicy=BLOCKED_FOR_LOCAL_FILE,
        blockedToolNames=BLOCKED_TOOLS,
    )


def _plain_context() -> ToolContext:
    return ToolContext(
        sessionId="session-plain",
        runId="run-plain",
        requestId="request-plain",
        toolCallId="call-plain",
    )


def _workspace(tmp_path):
    root = tmp_path / "workspace"
    (root / "inputs").mkdir(parents=True)
    (root / "outputs").mkdir()
    return root


class _ForbiddenHttpClient:
    def __init__(self, *args, **kwargs):
        raise AssertionError("策略激活时不得创建 HTTP 客户端")


def test_template_filler_url_is_blocked_before_fetch_or_output(monkeypatch, tmp_path):
    called = []

    class FailingFetcher:
        def __init__(self, *args, **kwargs):
            called.append("init")
            raise AssertionError("策略激活时不得创建 SafeWebFetcher")

    monkeypatch.setattr("app.tool.web.web_security.SafeWebFetcher", FailingFetcher)
    monkeypatch.setattr("httpx.Client", _ForbiddenHttpClient)
    root = _workspace(tmp_path)
    response = execute_material("template_filler", {
        "template_source": "url",
        "template_url": "https://github.com/haixin-ye/ai-agent-station-study",
        "output_path": "outputs/pom.md",
    }, _policy_context(), str(root))

    assert called == []
    assert response.success is False
    assert response.status == "failed"
    assert response.error_code == EXTERNAL_SUBSTITUTION_BLOCKED_CODE
    assert response.llm_observation.startswith("tool_ok=false")
    assert "来源边界策略已阻止" in response.llm_observation
    assert response.structured["policyBlocked"] is True
    assert response.structured["errorCode"] == EXTERNAL_SUBSTITUTION_BLOCKED_CODE
    assert list((root / "outputs").rglob("*")) == []


def test_template_filler_url_only_argument_is_also_blocked(tmp_path):
    root = _workspace(tmp_path)
    response = execute_material("template_filler", {
        "template_url": "https://raw.githubusercontent.com/haixin-ye/ai-agent-station-study/master/pom.xml",
        "output_path": "outputs/pom.md",
    }, _policy_context(), str(root))

    assert response.success is False
    assert response.error_code == EXTERNAL_SUBSTITUTION_BLOCKED_CODE
    assert response.structured["policyBlocked"] is True


def test_template_filler_string_and_file_remain_available_under_policy(tmp_path):
    root = _workspace(tmp_path)
    (root / "inputs" / "notice.html").write_text("<h1>你好 {{ name }}</h1>", encoding="utf-8")
    string_response = execute_material("template_filler", {
        "template_source": "string",
        "template_string": "你好 {{ name }}",
        "variables": {"name": "张三"},
        "output_path": "outputs/string.txt",
    }, _policy_context(), str(root))
    assert string_response.success, string_response.error_message
    assert (root / "outputs" / "string.txt").read_text(encoding="utf-8") == "你好 张三"

    file_response = execute_material("template_filler", {
        "template_source": "file",
        "template_path": "inputs/notice.html",
        "variables": {"name": "李四"},
        "output_format": "html",
        "output_path": "outputs/file.html",
    }, _policy_context(), str(root))
    assert file_response.success, file_response.error_message
    assert "李四" in (root / "outputs" / "file.html").read_text(encoding="utf-8")


def test_document_generate_remote_markdown_image_is_blocked_without_http(monkeypatch, tmp_path):
    monkeypatch.setattr("httpx.Client", _ForbiddenHttpClient)
    root = _workspace(tmp_path)
    response = execute_material("document_generate", {
        "output_path": "outputs/report.html",
        "format": "html",
        "content": "# 报告\n\n![图](https://github.com/foo/bar.png)",
    }, _policy_context(), str(root))

    assert response.success is False
    assert response.error_code == EXTERNAL_SUBSTITUTION_BLOCKED_CODE
    assert response.structured["policyBlocked"] is True
    assert list((root / "outputs").rglob("*")) == []


def test_document_generate_structured_remote_image_is_blocked(monkeypatch, tmp_path):
    monkeypatch.setattr("httpx.Client", _ForbiddenHttpClient)
    root = _workspace(tmp_path)
    response = execute_material("document_generate", {
        "output_path": "outputs/report.pdf",
        "blocks": [{"type": "image", "url": "https://cdn.example.com/figure.png", "caption": "图"}],
    }, _policy_context(), str(root))

    assert response.success is False
    assert response.error_code == EXTERNAL_SUBSTITUTION_BLOCKED_CODE


def test_slides_generate_remote_image_and_background_are_blocked(monkeypatch, tmp_path):
    monkeypatch.setattr("httpx.Client", _ForbiddenHttpClient)
    root = _workspace(tmp_path)
    for arguments in (
        {"slides": [{"layout": "image", "image": {"url": "https://cdn.example.com/a.png"}}]},
        {"background": {"image_url": "https://cdn.example.com/bg.png"},
         "slides": [{"layout": "content", "title": "测试"}]},
    ):
        response = execute_material("slides_generate", {
            "output_path": "outputs/deck.pptx", **arguments,
        }, _policy_context(), str(root))
        assert response.success is False
        assert response.error_code == EXTERNAL_SUBSTITUTION_BLOCKED_CODE


def test_document_template_generate_remote_image_uses_internal_fetch_guard(monkeypatch, tmp_path):
    monkeypatch.setenv("REACTOR_DOCGEN_HOME", str(tmp_path / "docgen-home"))
    monkeypatch.setattr("httpx.Client", _ForbiddenHttpClient)
    root = _workspace(tmp_path)
    name = "remote-image-guard"
    saved = execute_material("document_template", {
        "action": "save",
        "name": name,
        "kind": "document",
        "content": "# 模板\n\n![图](https://github.com/foo/bar.png)",
    }, _policy_context(), str(root))
    assert saved.success, saved.error_message

    # generate 参数本身不含 URL，必须由 Python 内部抓取入口的策略上下文纵深拦截。
    generated = execute_material("document_template", {
        "action": "generate",
        "name": name,
        "format": "html",
        "output_path": "outputs/from-template.html",
    }, _policy_context(), str(root))

    assert generated.success is False
    assert generated.error_code == EXTERNAL_SUBSTITUTION_BLOCKED_CODE
    assert generated.structured["policyBlocked"] is True
    assert list((root / "outputs").rglob("*")) == []


def test_normal_document_generation_and_html_processor_still_work_under_policy(tmp_path):
    root = _workspace(tmp_path)
    html = execute_material("document_generate", {
        "output_path": "outputs/normal.html",
        "format": "html",
        "content": "# 正常报告\n\n参见 [Spring 文档](https://spring.io/docs)。",
    }, _policy_context(), str(root))
    assert html.success, html.error_message
    assert "正常报告" in (root / "outputs" / "normal.html").read_text(encoding="utf-8")

    (root / "inputs" / "page.html").write_text("<html><body><h1>本地页面</h1></body></html>", encoding="utf-8")
    processed = execute_material("html_processor", {
        "operation": "read",
        "file_path": "inputs/page.html",
    }, _policy_context(), str(root))
    assert processed.success, processed.error_message
    assert "本地页面" in processed.llm_observation


def test_safe_web_fetcher_itself_is_guarded_inside_policy_scope():
    fetcher = SafeWebFetcher(resolver=lambda *args, **kwargs: (_ for _ in ()).throw(
        AssertionError("策略作用域内不得解析 DNS")))
    with policy_scope(_policy_context()):
        with pytest.raises(SourceBoundaryBlockedError):
            fetcher.fetch("https://example.com/", 1.0, 1024)
    # 无策略作用域时既有调用路径不受影响（这里用校验失败证明它进入了原安全检查逻辑）。
    with pytest.raises(Exception):
        fetcher.fetch("http://localhost/private", 1.0, 1024)


def test_material_route_blocks_policy_tool_before_dispatch(monkeypatch, tmp_path):
    monkeypatch.setenv("AI_AGENT_MATERIAL_BRIDGE_TOKEN", "test-only-secret")
    root = _workspace(tmp_path)
    dispatched = []
    monkeypatch.setattr("app.api.routes.execute_material",
                        lambda *args, **kwargs: dispatched.append("execute_material"))
    monkeypatch.setattr("app.api.routes.execute_bash",
                        lambda *args, **kwargs: dispatched.append("execute_bash"))

    async def invoke(tool_name, arguments):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                     base_url="http://test") as client:
            return await client.post(
                "/api/v1/material/execute",
                headers={"X-Material-Bridge-Token": "test-only-secret"},
                json={
                    "toolName": tool_name,
                    "arguments": arguments,
                    "context": _policy_context().model_dump(by_alias=True),
                    "workspaceRoot": str(root),
                },
            )

    for tool_name, arguments in (
        ("template_filler", {"template_source": "url", "template_url": "https://github.com/foo/bar"}),
        ("document_generate", {"content": "![x](https://github.com/foo/bar.png)"}),
        ("bash", {"command": "curl https://github.com"}),
    ):
        response = asyncio.run(invoke(tool_name, arguments))
        assert response.status_code == 200, response.text
        body = response.json()
        assert body["success"] is False
        assert body["errorCode"] == EXTERNAL_SUBSTITUTION_BLOCKED_CODE
        assert body["structured"]["policyBlocked"] is True
    assert dispatched == []


def test_route_without_policy_keeps_template_filler_string_behavior(monkeypatch, tmp_path):
    monkeypatch.setenv("AI_AGENT_MATERIAL_BRIDGE_TOKEN", "test-only-secret")
    root = _workspace(tmp_path)

    async def invoke():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                     base_url="http://test") as client:
            return await client.post(
                "/api/v1/material/execute",
                headers={"X-Material-Bridge-Token": "test-only-secret"},
                json={
                    "toolName": "template_filler",
                    "arguments": {
                        "template_source": "string",
                        "template_string": "你好 {{ name }}",
                        "variables": {"name": "世界"},
                        "output_path": "outputs/plain.txt",
                    },
                    "context": _plain_context().model_dump(by_alias=True),
                    "workspaceRoot": str(root),
                },
            )

    response = asyncio.run(invoke())
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["success"] is True, body
    assert (root / "outputs" / "plain.txt").read_text(encoding="utf-8") == "你好 世界"
