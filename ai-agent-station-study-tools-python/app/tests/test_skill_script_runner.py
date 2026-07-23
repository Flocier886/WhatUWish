from pathlib import Path

from app.runtime.artifact_storage import resolve_storage_key

from app.runtime.models import ToolContext, ToolExecuteRequest
from app.tools.skill_script_runner import SkillScriptRunnerTool


SKILL_BASE = Path(__file__).resolve().parents[3] / "runtime" / "skills" / "community-script-fixture"


def execute_runner(script_path: str, arguments: dict | None = None, timeout: int = 5):
    """构造 skill_script_runner 测试请求，统一模拟 Java 侧传入的 action 调用。"""
    tool = SkillScriptRunnerTool()
    return tool.execute(
        ToolExecuteRequest(
            toolName="skill_script_runner",
            arguments={
                "requestId": "req-py-1",
                "skillExecutionId": "skill-exec-py-1",
                "skillName": "community-script-fixture",
                "skillVersion": "1.0.0",
                "skillBasePath": str(SKILL_BASE),
                "actionName": script_path.split("/")[-1].split(".")[0],
                "scriptPath": script_path,
                "runtime": "python",
                "arguments": arguments or {},
                "timeoutSeconds": timeout,
                "artifactPolicy": "optional",
            },
            context=ToolContext(requestId="req-py-1"),
        )
    )


def test_skill_script_runner_happy_path():
    """验证脚本在临时工作区执行，不污染原始 skill 包，并暂存 markdown 产物。"""
    original_output = SKILL_BASE / "output" / "pytest-summary.md"
    if original_output.exists():
        original_output.unlink()

    response = execute_runner("scripts/summarize.py", {"text": "hello runtime", "artifact_name": "pytest-summary"})

    assert response.success is True
    assert response.status == "success"
    assert response.structured["actionName"] == "summarize"
    assert response.structured["artifactRefs"][0]["artifactName"] == "pytest-summary.md"
    assert response.structured["artifactCaptureStatus"] == "stable_storage_pending_ledger"
    assert "hello runtime" in response.llm_observation
    assert "output/pytest-summary.md" in response.llm_observation
    assert response.artifacts
    staged_artifact = response.artifacts[0]
    assert staged_artifact.name == "output/pytest-summary.md"
    assert staged_artifact.file_name == "pytest-summary.md"
    assert staged_artifact.artifact_id
    assert staged_artifact.storage_key
    assert staged_artifact.storage_type == "local_artifact_storage"
    assert staged_artifact.source_type == "skill_generated_artifact"
    assert staged_artifact.source_name == "skill_script_runner"
    assert staged_artifact.file_size and staged_artifact.file_size > 0
    assert staged_artifact.metadata["relativePath"] == "output/pytest-summary.md"
    assert staged_artifact.storage_ref == staged_artifact.storage_key
    assert "hello runtime" in resolve_storage_key(staged_artifact.storage_key).read_text(encoding="utf-8")
    assert not original_output.exists()


def test_skill_script_runner_rejects_invalid_arguments():
    """验证脚本自行声明的参数错误会保留为稳定错误码。"""
    response = execute_runner("scripts/summarize.py", {})

    assert response.success is False
    assert response.status == "failed"
    assert response.error_code == "script_invalid_arguments"
    assert "text is required" in response.error_message


def test_skill_script_runner_preserves_dependency_blocked_status():
    """验证依赖缺失类失败会返回 blocked，供 agent 决定是否适配或停止。"""
    response = execute_runner("scripts/dependency_gap.py")

    assert response.success is False
    assert response.status == "blocked"
    assert response.error_code == "script_dependency_missing"
    assert response.structured["errorCode"] == "script_dependency_missing"


def test_skill_script_runner_timeout():
    """验证 runner 超时会返回 timeout 和恢复建议。"""
    response = execute_runner("scripts/timeout.py", timeout=1)

    assert response.success is False
    assert response.status == "timeout"
    assert response.error_code == "script_timeout"


def test_skill_script_runner_blocks_path_escape():
    """验证脚本路径不能逃出 skill 包根目录。"""
    response = execute_runner("../outside.py")

    assert response.success is False
    assert response.status == "blocked"
    assert response.error_code == "script_path_not_allowed"
