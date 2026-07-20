from app.runtime import context as runtime_context
from app.runtime.models import ToolExecuteRequest
from app.tools.artifact_save import ArtifactSaveTool
from app.tools.artifact_read import ArtifactReadTool
from app.tools.directory_list import DirectoryListTool
from app.tools.file_read import FileReadTool
from app.tools.file_search import FileSearchTool
from app.tools.web_search import WebSearchTool


def request(tool_name: str, arguments: dict):
    return ToolExecuteRequest(toolName=tool_name, arguments=arguments)


def test_file_read_observation_contains_content_preview(tmp_path, monkeypatch):
    monkeypatch.setattr(runtime_context, "WORKSPACE_ROOT", tmp_path)
    target = tmp_path / "notes.md"
    target.write_text("第一行\n关键内容：工具 observation 必须有事实\n", encoding="utf-8")

    response = FileReadTool().execute(request("file_read", {"path": "notes.md"}))

    assert response.success is True
    assert "关键内容" in response.llm_observation
    assert "内容长度" in response.llm_observation


def test_directory_list_observation_contains_entries(tmp_path, monkeypatch):
    monkeypatch.setattr(runtime_context, "WORKSPACE_ROOT", tmp_path)
    (tmp_path / "docs").mkdir()
    (tmp_path / "docs" / "guide.md").write_text("guide", encoding="utf-8")

    response = DirectoryListTool().execute(request("directory_list", {"path": ".", "maxDepth": 2}))

    assert response.success is True
    assert "docs/" in response.llm_observation
    assert "guide.md" in response.llm_observation


def test_file_search_observation_contains_match_snippet(tmp_path, monkeypatch):
    monkeypatch.setattr(runtime_context, "WORKSPACE_ROOT", tmp_path)
    target = tmp_path / "guide.md"
    target.write_text("普通内容\nlookup works for observation\n", encoding="utf-8")

    response = FileSearchTool().execute(request("file_search", {"query": "lookup works", "path": "."}))

    assert response.success is True
    assert "guide.md" in response.llm_observation
    assert "lookup works" in response.llm_observation


def test_artifact_read_observation_contains_artifact_preview(tmp_path, monkeypatch):
    monkeypatch.setattr(runtime_context, "WORKSPACE_ROOT", tmp_path)
    monkeypatch.setattr(runtime_context, "DEFAULT_ARTIFACT_DIR", tmp_path / "artifacts")
    artifact_dir = runtime_context.ensure_artifact_dir()
    artifact = artifact_dir / "001-summary.md"
    artifact.write_text("产物正文：observation 需要可读预览", encoding="utf-8")

    response = ArtifactReadTool().execute(request("artifact_read", {"name": "summary.md"}))

    assert response.success is True
    assert "产物正文" in response.llm_observation
    assert "已读取产物" in response.llm_observation


def test_artifact_save_and_read_should_close_reference_loop(tmp_path, monkeypatch):
    monkeypatch.setattr(runtime_context, "WORKSPACE_ROOT", tmp_path)
    monkeypatch.setattr(runtime_context, "DEFAULT_ARTIFACT_DIR", tmp_path / "artifacts")

    save_response = ArtifactSaveTool().execute(
        request("artifact_save", {"name": "tool-summary.txt", "content": "产物闭环内容", "artifactType": "text"})
    )

    assert save_response.success is True
    assert "artifactPath:" in save_response.llm_observation
    assert "artifactFileName:" in save_response.llm_observation

    read_by_name = ArtifactReadTool().execute(request("artifact_read", {"name": "tool-summary.txt"}))
    assert read_by_name.success is True
    assert "产物闭环内容" in read_by_name.llm_observation

    short_file_name = save_response.structured["fileName"]
    read_by_short_path = ArtifactReadTool().execute(
        request("artifact_read", {"name": "tool-summary.txt", "path": short_file_name})
    )
    assert read_by_short_path.success is True
    assert "产物闭环内容" in read_by_short_path.llm_observation


def test_web_search_observation_contains_titles_urls_and_placeholder_hint():
    response = WebSearchTool().execute(request("web_search", {"query": "agent tool observation", "limit": 2}))

    assert response.success is True
    assert "Search Result 1" in response.llm_observation
    assert "URL:" in response.llm_observation
    assert "占位搜索结果" in response.llm_observation
