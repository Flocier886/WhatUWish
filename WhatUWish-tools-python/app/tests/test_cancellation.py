"""T-51 S2c：取消令牌在路由包装与长工具下沉边界生效。"""

from __future__ import annotations

import asyncio
import threading
from types import SimpleNamespace

import pytest

from app.runtime.cancellation import (
    CancellationToken, bound_cancellation, ensure_current_not_cancelled,
)
from app.runtime.errors import ToolExecutionError
from app.tool.web.search_provider import SearchHit, SearchProviderSet


def test_token_raises_stable_error_after_cancel():
    token = CancellationToken("客户端已断开")
    token.cancel()

    with pytest.raises(ToolExecutionError) as caught:
        token.raise_if_cancelled("web_search_cancelled")

    assert caught.value.error_code == "web_search_cancelled"


def test_python_token_removes_listener_before_cancel():
    token = CancellationToken()
    calls: list[int] = []
    listener = lambda: calls.append(1)

    token.on_cancel(listener)
    token.remove_cancel_listener(listener)
    token.cancel()

    assert calls == []


def test_e2b_cancel_kills_remote_command_handle():
    from app.tool.code_execution.bash_sandbox import _run_command

    class Handle:
        def __init__(self) -> None:
            self.started = threading.Event()
            self.killed = threading.Event()

        def wait(self):
            self.started.set()
            self.killed.wait(2)
            return SimpleNamespace(exit_code=137, stdout="", stderr="killed")

        def kill(self) -> None:
            self.killed.set()

    class Commands:
        def __init__(self) -> None:
            self.handle = Handle()

        def run(self, *args, **kwargs):
            assert kwargs.get("background") is True
            return self.handle

    class Sandbox:
        def __init__(self) -> None:
            self.commands = Commands()

    sandbox = Sandbox()
    token = CancellationToken()
    outcome: dict[str, tuple] = {}

    worker = threading.Thread(
        target=lambda: outcome.update(value=_run_command(sandbox, "sleep 60", "/tmp", 60, token)))
    worker.start()
    try:
        assert sandbox.commands.handle.started.wait(2)
        token.cancel()
        worker.join(2)
        assert not worker.is_alive()
        assert sandbox.commands.handle.killed.is_set()
        assert outcome["value"][0] == 137
    finally:
        token.cancel()
        sandbox.commands.handle.killed.set()


def test_bound_token_stops_followup_provider_attempts():
    calls: list[str] = []

    class Provider:
        def __init__(self, name: str) -> None:
            self.name = name

        def search(self, query, limit, allowed_domains=(), blocked_domains=()):
            calls.append(self.name)
            return [SearchHit(title=self.name, url=f"https://{self.name}.example/a",
                              domain=f"{self.name}.example", snippet="", provider=self.name, rank=1)]

    token = CancellationToken("客户端已断开")
    provider_set = SearchProviderSet([Provider("first"), Provider("second")], concurrency=1)

    with bound_cancellation(token):
        # 首个 Provider 返回后取消；后续 Provider 不得再被调用。
        original = Provider("first").search

        def cancelling_search(query, limit, allowed_domains=(), blocked_domains=()):
            result = original(query, limit, allowed_domains, blocked_domains)
            token.cancel()
            return result

        provider_set._providers[0].search = cancelling_search  # type: ignore[attr-defined]
        with pytest.raises(ToolExecutionError) as caught:
            provider_set.search_first_with_summary("q", 5)

    assert caught.value.error_code == "web_search_cancelled"
    assert calls == ["first"]


def test_pre_cancelled_image_upload_writes_no_artifact():
    from app.tool.image_generation.core.image_core import GeneratedImage, _upload_generated_images

    class Adapter:
        def __init__(self) -> None:
            self.persisted = 0

        def persist(self, content, file_name):
            self.persisted += 1
            raise AssertionError("cancelled upload must not persist")

    class Request:
        output_file_name = "image.png"

    adapter = Adapter()
    token = CancellationToken("客户端已断开")
    token.cancel()

    with pytest.raises(ToolExecutionError) as caught:
        asyncio.run(_upload_generated_images(
            None, Request(), [GeneratedImage(data_url="data:image/png;base64,AAAA")],
            adapter, token,
        ))

    assert caught.value.error_code == "image_generation_cancelled"
    assert adapter.persisted == 0


def test_real_local_bash_cancel_kills_60s_process(tmp_path, monkeypatch):
    import os
    import time
    from threading import Thread

    from app.tool.code_execution.bash_sandbox import execute_bash
    from app.runtime.models import MaterialExecuteRequest

    root = tmp_path / "session-test"
    (root / "inputs").mkdir(parents=True)
    (root / "outputs").mkdir()
    monkeypatch.setenv("AI_AGENT_CODE_EXECUTION_ENABLED", "true")
    monkeypatch.setenv("AI_AGENT_CODE_EXECUTION_ALLOW_LOCAL", "true")
    monkeypatch.setenv("CODE_SANDBOX_BACKEND", "local")

    command = ("ping -n 60 127.0.0.1 > nul" if os.name == "nt" else "sleep 60")
    request = MaterialExecuteRequest(
        toolName="bash",
        arguments={"command": command, "__authorizedInputPaths": []},
        context={"sessionId": "test", "runId": "run-1", "toolCallId": "call-1"},
        workspaceRoot=str(root),
    )
    token = CancellationToken()
    results = []
    started = time.monotonic()
    worker = Thread(target=lambda: results.append(execute_bash(request, token)), daemon=True)
    worker.start()
    time.sleep(1.0)
    token.cancel()
    worker.join(5.0)

    assert not worker.is_alive(), "本地 bash 取消后 5s 内必须结束"
    assert results and results[0].status == "cancelled"
    assert results[0].error_code == "bash_cancelled"
    assert time.monotonic() - started < 5.0


def test_pre_cancelled_bash_returns_without_registering_outputs():
    from types import SimpleNamespace

    from app.tool.code_execution.bash_sandbox import execute_bash

    token = CancellationToken("客户端已断开")
    token.cancel()
    request = SimpleNamespace(tool_name="bash", arguments={}, context=None, workspace_root="")

    result = execute_bash(request, token)

    assert result.status == "cancelled"
    assert result.error_code == "bash_cancelled"
    assert result.material_outputs == []


def test_report_cancellation_discards_partial_text_without_persisting(monkeypatch):
    from types import SimpleNamespace

    import app.tool.report.service as report_service
    from app.tool.report.models import ReportOutputType

    token = CancellationToken("客户端已断开")
    persisted: list[str] = []

    class Adapter:
        last_statistics = SimpleNamespace(as_dict=lambda: {
            "acceptedArtifactCount": 1, "truncatedArtifactCount": 0, "inputChars": 10,
        })

        def download_all_files(self, artifacts):
            return []

    monkeypatch.setattr(report_service, "ReportArtifactAdapter", lambda settings: Adapter())
    monkeypatch.setattr(report_service, "persist_text",
                        lambda *args, **kwargs: persisted.append(args[0]))

    def fake_report(*args, **kwargs):
        yield "第一段"
        token.cancel()
        yield "第二段"

    monkeypatch.setattr(report_service, "report", fake_report)
    settings = SimpleNamespace(
        delta_batch_chars=100, delta_interval_ms=1000, max_delta_chars=10_000,
        model="report-model", max_input_chars=1000,
    )
    request = SimpleNamespace(
        task="写报告", input_artifacts=[], output_file_name="report.md",
        output_type=ReportOutputType.MARKDOWN, execution_id="report-cancel-1",
    )

    result = report_service.ReportService(settings).run(
        request, emit=lambda event: None, cancellation=token,
    )

    assert result.status.value == "failed"
    assert result.error_code == "report_cancelled"
    assert persisted == []


def test_disconnect_watcher_sets_token():
    from app.api.routes import watch_disconnect

    class Request:
        def __init__(self) -> None:
            self.messages = iter([{"type": "http.request"}, {"type": "http.disconnect"}])

        async def receive(self):
            return next(self.messages)

    token = CancellationToken()
    asyncio.run(watch_disconnect(Request(), token, "客户端已断开"))
    assert token.is_cancelled
    assert token.reason == "客户端已断开"


def test_current_token_is_none_outside_binding():
    with bound_cancellation(None):
        ensure_current_not_cancelled("unused")
