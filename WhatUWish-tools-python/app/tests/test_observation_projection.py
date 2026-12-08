from app.tool.material.observation import project


def test_material_results_become_readable_without_json():
    text = project("pdf_reader", {"page_count": 3, "file_name": "brief.pdf", "operation": "read"})
    assert "材料工具执行完成：pdf_reader" in text
    assert "页数 3" in text
    assert "brief.pdf" in text
    assert not text.strip().startswith("{")
    assert '"page_count"' not in text

    text = project("data_clean", {"row_count": 42, "operation": "clean"})
    assert "行数 42" in text
    assert "下一步" in text

    text = project("word_reader", {"char_count": 1200, "paragraph_count": 6, "operation": "read"})
    assert "字符数 1200" in text
    assert "段数 6" in text


def test_material_observation_never_leaks_internal_alias_and_keeps_full_artifact_id():
    full_id = "0123456789abcdef0123456789abcdef"
    samples = [
        ("text_processor", {"file_name": f"{full_id}-notes.txt", "operation": "read"}),
        ("pdf_reader", {"file": f"inputs/artifacts/{full_id}-report.pdf", "page_count": 2}),
        ("image_ocr", {"file_name": f"inputs/artifacts/{full_id}-figure.png", "char_count": 12}),
    ]
    for tool_name, data in samples:
        text = project(tool_name, data)
        assert "artifact-" not in text, (tool_name, text)
        assert full_id in text, (tool_name, text)


def test_docgen_generation_is_readable_and_keeps_outputs():
    text = project(
        "excel_generator",
        {
            "format": "xlsx",
            "file_size_bytes": 2048,
            "sheet_names": ["销售", "汇总"],
            "stats": {"sheets": 2, "charts": 1},
            "warnings": ["示例警告"],
        },
        [{"relativePath": "outputs/sales.xlsx", "fileName": "sales.xlsx", "artifactId": "a1"}],
    )
    assert "文档工具执行完成：excel_generator" in text
    assert "outputs/sales.xlsx" in text
    assert "工作表：2 个" in text
    assert "统计：sheets=2，charts=1" in text
    assert "警告：示例警告" in text
    assert not text.strip().startswith("{")
    assert '"file_size_bytes"' not in text


def test_docgen_template_listing_is_not_json():
    text = project("document_template", {"templates": [{"name": "a"}, {"name": "b"}]})
    assert "模板操作：document_template（2 个模板）" in text
    assert not text.strip().startswith("{")
