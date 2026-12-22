"""D262/D265/OM-19：Python 失败信封直测与材料异常脱敏。"""

from __future__ import annotations

import pytest

from app.runtime.models import ToolContext
from app.tool.base import BasePythonTool, failure_observation
from app.tool.material import service as material_service


def _count(text: str, marker: str) -> int:
    return text.count(marker)


@pytest.mark.parametrize(
    ("error_code", "message", "reason", "next_word"),
    [
        ("not_found", "文件不存在", "未找到所需资源。", "路径"),
        ("invalid_argument", "path 不能为空", "调用参数不正确。", "修正"),
        ("upstream_error", "上游服务拒绝", "上游服务拒绝或暂时不可用。", "稍后重试"),
        ("RUN_CANCELLED", "用户已停止运行。", "操作已取消，未完成。", "重新发起"),
        ("timeout", "request deadline exceeded", "操作超时，未完成。", "缩小范围"),
        ("execution_error", "unexpected failure", "工具执行时出现异常。", "不要反复重试"),
        ("external_substitution_blocked", "来源边界策略已阻止该工具调用。",
         "来源边界策略已阻止该工具调用。", "上传"),
    ],
)
def test_failure_envelope_covers_all_categories(error_code, message, reason, next_word):
    envelope = failure_observation(error_code, message)
    assert envelope.startswith("tool_ok=false\n")
    assert f"原因：{reason}" in envelope
    assert "下一步：" in envelope and next_word in envelope
    assert _count(envelope, "tool_ok=false") == 1


def test_failure_envelope_sanitizes_urls_stacks_java_and_chunked():
    envelope = failure_observation(
        "upstream_error",
        "https://user:pass@secret.example/path?token=abc chunked "
        "java.lang.RuntimeException: boom\n\tat com.flocier.Foo.bar(Foo.java:12)",
        "detail http://internal.example/api",
    )
    assert "https://" not in envelope and "http://" not in envelope
    assert "secret.example" not in envelope
    assert "internal.example" not in envelope
    assert "java." not in envelope
    assert "chunked" not in envelope.lower()
    assert "\tat " not in envelope
    assert "user:pass" not in envelope


def test_cancelled_envelope_keeps_one_reason_and_moves_message_to_detail():
    # D265：取消消息不再拼进原因，避免同一原因出现两次。
    envelope = failure_observation("RUN_CANCELLED", "用户已停止运行。", "工具 bash 已取消，未执行。")
    assert _count(envelope, "操作已取消，未完成。") == 1
    assert "\n原因：操作已取消，未完成。\n" in envelope
    assert "未完成。 用户已停止运行" not in envelope
    assert "详情：用户已停止运行。 工具 bash 已取消，未执行。" in envelope

    same = failure_observation("RUN_CANCELLED", "操作已取消，未完成。", None)
    assert _count(same, "操作已取消，未完成。") == 1
    assert "详情：" not in same


def test_base_failure_reuses_existing_envelope_without_duplicate():
    class DummyTool(BasePythonTool):
        name = "dummy"
        description = "dummy"

        def execute(self, request):
            raise NotImplementedError

    existing = "tool_ok=false\n原因：已有失败\n下一步：稍后重试"
    reused = DummyTool().failure("upstream_error", "raw detail", llm_observation=existing)
    assert reused.llm_observation == existing
    assert _count(reused.llm_observation, "tool_ok=false") == 1

    wrapped = DummyTool().failure("not_found", "文件不存在")
    assert wrapped.llm_observation.startswith("tool_ok=false\n原因：未找到所需资源。")
    assert _count(wrapped.llm_observation, "tool_ok=false") == 1
    assert wrapped.error_code == "not_found"
    assert wrapped.error_message == "文件不存在"


@pytest.mark.parametrize(
    "leak",
    [
        "RuntimeError: internal C:\\secret\\token.csv material-123",
        "ValueError: 材料路径超出工作区 D:/private/data.csv",
        "boom material-should-not-leak",
    ],
)
def test_material_internal_failure_never_leaks_exception_details(tmp_path, monkeypatch, leak):
    # OM-19：任何兜底异常统一为受控错误码与文案，不把 str(exc) 暴露给模型或客户端。
    root = tmp_path / "workspace"
    (root / "inputs").mkdir(parents=True)
    (root / "outputs").mkdir()

    def fail(_name):
        raise ValueError(leak)

    monkeypatch.setattr(material_service, "resolve_tool", fail)
    context = ToolContext(sessionId="s-1", runId="r-1", requestId="q-1", toolCallId="c-1")
    response = material_service.execute_material(
        "csv_processor", {"operation": "read", "file_path": "inputs/a.csv"}, context, str(root)
    )

    expected = "材料解析失败，请检查文件格式、工作区路径、参数与服务依赖。"
    assert response.success is False
    assert response.status == "failed"
    assert response.error_code == "material_tool_failed"
    assert response.output == expected
    assert response.error_message == expected
    assert response.llm_observation == expected
    for secret in ("RuntimeError", "ValueError", "boom", "secret", "material-", "D:/private", "C:\\"):
        assert secret not in response.llm_observation
        assert secret not in response.error_message
        assert secret not in response.output
