from app.tool.registry import TOOL_REGISTRY


def test_registry_should_expose_only_current_tools():
    names = {tool.name for tool in TOOL_REGISTRY.list_tools()}
    assert "web_search" in names
    assert "web_fetch" in names
    assert "artifact_read" not in names
    assert "artifact_save" not in names

    for legacy in (
        "directory_list",
        "file_search",
        "file_read",
        "file_write",
        "json_extract",
        "skill_script_runner",
    ):
        assert legacy not in names
