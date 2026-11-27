from app.runtime import context as runtime_context
from app.runtime.models import ToolExecuteRequest
from app.tool.artifact.artifact_save import ArtifactSaveTool
from app.tool.artifact.artifact_read import ArtifactReadTool
from app.tool.web.search_provider import SearchHit
from app.tool.web.web_search import WebSearchTool


def request(tool_name: str, arguments: dict):
    return ToolExecuteRequest(toolName=tool_name, arguments=arguments)


def test_artifact_read_observation_contains_artifact_preview(tmp_path, monkeypatch):
    monkeypatch.setattr(runtime_context, "WORKSPACE_ROOT", tmp_path)
    monkeypatch.setattr(runtime_context, "DEFAULT_ARTIFACT_DIR", tmp_path / "artifacts")
    monkeypatch.setenv("AI_AGENT_ARTIFACT_STORAGE_DIR", str(tmp_path / "artifact-storage"))
    saved = ArtifactSaveTool().execute(
        request("artifact_save", {"name": "summary.md", "content": "产物正文：observation 需要可读预览"})
    )
    assert saved.success is True

    response = ArtifactReadTool().execute(request("artifact_read", {
        "artifactId": saved.structured["artifactId"],
        "storageType": saved.structured["storageType"],
        "storageKey": saved.structured["storageKey"],
    }))

    assert response.success is True
    assert "产物正文" in response.llm_observation
    assert "已读取 artifact" in response.llm_observation


def test_artifact_save_and_read_should_close_reference_loop(tmp_path, monkeypatch):
    monkeypatch.setattr(runtime_context, "WORKSPACE_ROOT", tmp_path)
    monkeypatch.setattr(runtime_context, "DEFAULT_ARTIFACT_DIR", tmp_path / "artifacts")
    monkeypatch.setenv("AI_AGENT_ARTIFACT_STORAGE_DIR", str(tmp_path / "artifact-storage"))

    save_response = ArtifactSaveTool().execute(
        request("artifact_save", {"name": "tool-summary.txt", "content": "产物闭环内容", "artifactType": "text"})
    )

    assert save_response.success is True
    assert "artifactId:" in save_response.llm_observation
    assert "storageKey:" in save_response.llm_observation
    assert save_response.artifacts
    saved_artifact = save_response.artifacts[0]
    assert saved_artifact.file_name == save_response.structured["fileName"]
    assert saved_artifact.artifact_id == save_response.structured["artifactId"]
    assert saved_artifact.storage_key == save_response.structured["storageKey"]
    assert saved_artifact.storage_type == save_response.structured["storageType"]
    assert saved_artifact.storage_ref == save_response.structured["storageRef"]
    assert saved_artifact.source_type == "artifact_save"
    assert saved_artifact.source_name == "artifact_save"
    assert saved_artifact.file_size == save_response.structured["fileSize"]
    assert saved_artifact.mime_type == save_response.structured["mimeType"]

    read_by_private_locator = ArtifactReadTool().execute(
        request("artifact_read", {
            "artifactId": saved_artifact.artifact_id,
            "storageType": saved_artifact.storage_type,
            "storageKey": saved_artifact.storage_key,
        })
    )
    assert read_by_private_locator.success is True
    assert "产物闭环内容" in read_by_private_locator.llm_observation
    assert "storageKey" not in read_by_private_locator.llm_observation
    assert read_by_private_locator.artifacts == []

    legacy_read = ArtifactReadTool().execute(request("artifact_read", {"artifactId": saved_artifact.artifact_id}))
    assert legacy_read.success is False
    assert legacy_read.error_code == "invalid_argument"


def test_artifact_save_should_return_structured_failure_when_storage_is_unavailable(monkeypatch):
    def unavailable(*_args, **_kwargs):
        raise OSError("storage unavailable")

    monkeypatch.setattr("app.tool.artifact.artifact_save.persist_text", unavailable)

    response = ArtifactSaveTool().execute(
        request("artifact_save", {"name": "report.txt", "content": "artifact content"})
    )

    assert response.success is False
    assert response.status == "failed"
    assert response.error_code == "artifact_storage_error"
    assert "artifact storage" in response.llm_observation


def test_web_search_observation_contains_real_source_summary(monkeypatch):
    class StubSearchProvider:
        def search_first_with_summary(self, query: str, limit: int, allowed, blocked):
            from app.tool.web.search_provider import SearchResult

            assert query == "agent tool observation"
            assert limit == 2
            assert allowed == blocked == ()
            return SearchResult([
                SearchHit(
                    title="真实研究来源",
                    url="https://example.com/research",
                    domain="example.com",
                    snippet="这是经过 Provider 返回并规范化的真实来源摘要。",
                    provider="tavily",
                    rank=1,
                )
            ])

    monkeypatch.setattr("app.tool.web.web_search.create_search_provider", lambda: StubSearchProvider())
    response = WebSearchTool().execute(request("web_search", {"query": "agent tool observation", "limit": 2}))

    assert response.success is True
    assert "真实研究来源" in response.llm_observation
    assert "URL:" in response.llm_observation
    assert "example.com (tavily)" in response.llm_observation
    assert "占位" not in response.llm_observation
    assert response.metadata == {"limit": 2, "resultCount": 1, "provider": "tavily"}
