"""材料工具的授权入口、原始字节交接、解析及稳定结果回归。"""

import asyncio
import io
import json

import httpx
import pytest

from app.main import app
from app.material.service import execute_material
from app.runtime.artifact_storage import (
    read_artifact_range, reset_artifact_storage_runtime, resolve_artifact_key,
)
from app.runtime.models import ToolContext


@pytest.fixture(autouse=True)
def isolated_storage(tmp_path, monkeypatch):
    monkeypatch.setenv("AI_AGENT_ARTIFACT_STORAGE_TYPE", "local_artifact_storage")
    monkeypatch.setenv("AI_AGENT_ARTIFACT_STORAGE_DIR", str(tmp_path / "artifacts"))
    reset_artifact_storage_runtime()
    yield
    reset_artifact_storage_runtime()


def _context() -> ToolContext:
    return ToolContext(sessionId="material-session", runId="material-run",
                       requestId="material-request", toolCallId="material-call")


def test_material_route_requires_service_token_before_parsing_upload(monkeypatch):
    monkeypatch.setenv("AI_AGENT_MATERIAL_BRIDGE_TOKEN", "test-only-secret")

    async def invoke(headers):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                    base_url="http://test") as client:
            return await client.post("/api/v1/material/execute", headers=headers,
                                     content=b"untrusted multipart body")

    assert asyncio.run(invoke({})).status_code == 403
    assert asyncio.run(invoke({"X-Material-Bridge-Token": "wrong"})).status_code == 403
    assert asyncio.run(invoke({"X-Material-Bridge-Token": "test-only-secret"})).status_code == 422


def test_material_route_maps_authorized_bytes_without_a_running_service(monkeypatch):
    monkeypatch.setenv("AI_AGENT_MATERIAL_BRIDGE_TOKEN", "test-only-secret")

    async def invoke():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                    base_url="http://test") as client:
            return await client.post("/api/v1/material/execute",
                headers={"X-Material-Bridge-Token": "test-only-secret"},
                data={"toolName": "csv_processor", "argumentsJson": json.dumps({
                    "operation": "read", "file_path": "@input/0"}),
                    "contextJson": _context().model_dump_json(by_alias=True),
                    "outputTransport": "java_store"},
                files=[("files", ("sales.csv", b"name,amount\nAda,4\n", "text/csv"))])

    response = asyncio.run(invoke())
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["success"] is True
    assert "Ada" in payload["llmObservation"]
    assert "storageKey" not in response.text


def test_csv_read_and_nested_locator_rejection():
    result = execute_material("csv_processor", {"operation": "read",
        "file_path": "@input/0"}, _context(), [("sales.csv", b"name,amount\nAlice,12\nBob,5\n")])
    assert result.success and "Alice" in result.llm_observation
    denied = execute_material("sql_query", {"query": "SELECT * FROM data",
        "tables": {"data": {"uri": "file:///private/secret.csv"}}}, _context(), [])
    assert not denied.success
    assert "private" not in denied.llm_observation


def test_material_input_size_budget_rejects_oversize_bytes(monkeypatch):
    from app.material import service

    monkeypatch.setattr(service, "_MAX_INPUT", 2)
    response = execute_material("csv_processor", {"operation": "read", "file_path": "@input/0"},
                                _context(), [("rows.csv", b"a,b")])
    assert not response.success
    assert "预算" in response.llm_observation


def test_pdf_word_and_excel_original_bytes_are_parsed():
    import fitz
    from docx import Document
    from openpyxl import Workbook

    pdf = fitz.open()
    page = pdf.new_page()
    page.insert_text((72, 72), "PDF material fact")
    pdf_bytes = pdf.tobytes()
    pdf.close()
    document = Document()
    document.add_heading("Word material fact", 1)
    word_file = io.BytesIO()
    document.save(word_file)
    workbook = Workbook()
    workbook.active.append(["person", "score"])
    workbook.active.append(["Ada", 9])
    excel_file = io.BytesIO()
    workbook.save(excel_file)

    cases = (
        ("pdf_reader", "facts.pdf", pdf_bytes, "PDF material fact"),
        ("pdf_structure", "facts.pdf", pdf_bytes, "page_count"),
        ("citation_extractor", "facts.pdf", pdf_bytes, "citations"),
        ("word_reader", "facts.docx", word_file.getvalue(), "Word material fact"),
        ("excel_reader", "facts.xlsx", excel_file.getvalue(), "Ada"),
    )
    for tool, filename, content, expected in cases:
        response = execute_material(tool, {"file_path": "@input/0"},
                                    _context(), [(filename, content)])
        assert response.success, (tool, response.error_message)
        assert expected in response.llm_observation, tool


def test_pdf_merge_accepts_master_merge_files_without_primary_file_path():
    import fitz

    document = fitz.open()
    document.new_page().insert_text((72, 72), "Merge fact")
    pdf_bytes = document.tobytes()
    document.close()
    response = execute_material("pdf_reader", {"operation": "merge",
        "merge_files": ["@input/0", "@input/1"]}, _context(),
        [("first.pdf", pdf_bytes), ("second.pdf", pdf_bytes)], "java_store")
    assert response.success, response.error_message
    assert len(response.material_outputs) == 1


def test_pdf_read_respects_one_based_page_selection():
    import fitz

    document = fitz.open()
    document.new_page().insert_text((72, 72), "First page only")
    document.new_page().insert_text((72, 72), "Second page fact")
    content = document.tobytes()
    document.close()
    response = execute_material("pdf_reader", {"operation": "read", "file_path": "@input/0",
        "start_page": 2, "end_page": 2}, _context(), [("pages.pdf", content)])
    assert response.success, response.error_message
    assert "Second page fact" in response.llm_observation
    assert "First page only" not in response.llm_observation


def test_dataprep_spill_is_stable_and_can_be_reused():
    response = execute_material("data_clean", {"data": [{"name": "Ada", "amount": 4}],
        "operations": [{"type": "trim_whitespace"}], "force_spill": True}, _context(), [])
    assert response.success, response.error_message
    assert len(response.artifacts) == 1
    artifact_id = response.artifacts[0].artifact_id
    assert response.structured["result"]["artifact"]["artifactId"] == artifact_id
    key = resolve_artifact_key(artifact_id)
    assert key is not None
    content = read_artifact_range(key, 0, 4096)
    assert json.loads(content.decode("utf-8").strip())["amount"] == 4
    continued = execute_material("sql_query", {"query": "SELECT SUM(amount) AS total FROM data",
        "artifact": "@input/0"}, _context(), [("continued.jsonl", content)])
    assert continued.success, continued.error_message
    assert '"total": 4' in continued.llm_observation


def test_local_output_can_return_bytes_to_java_without_shared_directory():
    import base64

    response = execute_material("data_clean", {"data": [{"amount": 4}],
        "operations": [{"type": "trim_whitespace"}], "force_spill": True},
        _context(), [], "java_store")
    assert response.success, response.error_message
    assert response.artifacts == []
    assert len(response.material_outputs) == 1
    output = response.material_outputs[0]
    assert output["artifactId"] == response.structured["result"]["artifact"]["artifactId"]
    assert json.loads(base64.b64decode(output["contentBase64"]).decode("utf-8").strip())["amount"] == 4


def test_python_store_removes_new_object_if_response_construction_fails(monkeypatch, tmp_path):
    from app.material import service
    from app.runtime.artifact_storage import artifact_storage_root

    def fail_after_persist(*_args):
        raise RuntimeError("response mapping failed")

    monkeypatch.setattr(service, "_sanitize", fail_after_persist)
    response = execute_material("csv_processor", {"operation": "write",
        "file_path": "@output/result.csv", "data": [{"name": "Ada"}]},
        _context(), [], "python_store")
    assert not response.success
    assert list(artifact_storage_root().rglob("*.csv")) == []


def test_large_inline_result_spills_instead_of_silent_truncation():
    records = [{"name": f"row-{index}", "description": "x" * 90} for index in range(200)]
    response = execute_material("data_clean", {"data": records,
        "operations": [{"type": "trim_whitespace"}]}, _context(), [], "java_store")
    assert response.success, response.error_message
    assert response.structured["result"]["spilled"] is True
    assert response.structured["result"]["row_count"] == 200
    assert response.structured["result"]["artifact"]["artifactId"] == response.material_outputs[0]["artifactId"]


def test_large_valid_rows_are_spilled_without_losing_ledger_summary():
    records = [{"id": index, "note": "x" * 90} for index in range(200)]
    records.append({"id": None, "note": "invalid"})
    response = execute_material("data_validate", {"data": records,
        "schema": {"columns": {"id": {"required": True, "nullable": False}}},
        "return_valid_rows": True}, _context(), [], "java_store")
    assert response.success, response.error_message
    assert response.structured["result"]["summary"]["invalid_rows"] == 1
    assert response.structured["result"]["valid_artifact"]["artifactId"] == response.material_outputs[0]["artifactId"]
    assert "valid_data" not in response.structured["result"]


def test_ocr_missing_configuration_and_mocked_multimodal_request(tmp_path, monkeypatch):
    from app.material.docread import image_ocr

    image = tmp_path / "scan.png"
    image.write_bytes(b"image-placeholder")
    monkeypatch.delenv("OCR_TYPE", raising=False)
    monkeypatch.setattr(image_ocr, "load_application_configuration", lambda: {"material-ocr": {}})
    with pytest.raises(RuntimeError, match="OCR 后端未配置"):
        image_ocr.run_image_ocr_sync(str(image))

    monkeypatch.setattr(image_ocr, "load_application_configuration", lambda: {
        "material-ocr": {"type": "vlm-ocr", "api-base": "https://ocr.example/v1",
                         "api-key": "private", "model": "vision"}})
    captured = {}

    class FakeResponse:
        def raise_for_status(self):
            return None

        def json(self):
            return {"choices": [{"message": {"content": "识别文字"}}]}

    class FakeClient:
        def __init__(self, **kwargs):
            captured["options"] = kwargs

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return None

        def post(self, url, **kwargs):
            captured["url"] = url
            captured["request"] = kwargs
            return FakeResponse()

    monkeypatch.setattr(image_ocr.httpx, "Client", FakeClient)
    result = image_ocr.run_image_ocr_sync(str(image), lang="ch")
    assert result["text"] == "识别文字"
    assert captured["url"] == "https://ocr.example/v1/chat/completions"
    assert captured["options"]["trust_env"] is False
    assert "中文文字" in captured["request"]["json"]["messages"][0]["content"][0]["text"]


def test_data_transform_accepts_arithmetic_and_rejects_python_escape():
    ordinary = execute_material("data_transform", {"data": [{"amount": 4}],
        "transformations": [{"type": "derive", "expression": "amount * 2",
                             "new_column": "double"}]}, _context(), [])
    assert ordinary.success, ordinary.error_message
    assert '"double": 8' in ordinary.llm_observation
    escaped = execute_material("data_transform", {"data": [{"amount": 4}],
        "transformations": [{"type": "derive",
                             "expression": "amount.__class__.__mro__",
                             "new_column": "unsafe"}]}, _context(), [])
    assert not escaped.success


def test_sql_rejects_mutating_cte_and_multiple_statements():
    for query in ("DELETE FROM data", "SELECT * FROM data; DROP TABLE data",
                  "WITH x AS (DELETE FROM data RETURNING *) SELECT * FROM x"):
        response = execute_material("sql_query", {"query": query,
            "data": [{"amount": 4}]}, _context(), [])
        assert not response.success, query


def test_master_fill_value_contract_is_preserved():
    from app.material.dataprep.data_clean import DataCleanTool

    properties = DataCleanTool().parameters["properties"]["operations"]["items"]["properties"]
    assert "fill_value" in properties and "value" not in properties
    result = execute_material("data_clean", {"data": [{"value": 1}, {"value": None}],
        "operations": [{"type": "fill_missing", "columns": ["value"], "fill_value": 0}]},
        _context(), [])
    assert result.success, result.error_message
    assert '"values_filled": 1' in result.llm_observation


def test_data_merge_aggregate_validate_and_named_sql_use_real_rows():
    left = [{"id": 1, "amount": 4}, {"id": 2, "amount": 6}]
    right = [{"id": 1, "category": "A"}, {"id": 2, "category": "B"}]
    merged = execute_material("data_merge", {"left_data": left, "right_data": right,
        "on": ["id"]}, _context(), [])
    assert merged.success, merged.error_message
    rows = merged.structured["result"]["data"]
    assert len(rows) == 2 and rows[0]["category"] == "A"

    aggregated = execute_material("data_aggregate", {"data": rows,
        "operation": "groupby", "group_by": ["category"],
        "aggregations": {"amount": "sum"}}, _context(), [])
    assert aggregated.success, aggregated.error_message
    assert '"row_count": 2' in aggregated.llm_observation

    validated = execute_material("data_validate", {"data": rows,
        "schema": {"required_columns": ["id", "amount", "category"]}}, _context(), [])
    assert validated.success, validated.error_message

    queried = execute_material("sql_query", {"query":
        "SELECT SUM(s.amount) AS total FROM sales s JOIN labels l ON s.id = l.id",
        "tables": {"sales": left, "labels": right}}, _context(), [])
    assert queried.success, queried.error_message
    assert queried.structured["result"]["data"][0]["total"] == 10


def test_nested_dataset_tokens_are_resolved_for_concat_and_named_sql():
    first = b"id,amount\n1,4\n"
    second = b"id,amount\n2,6\n"
    concatenated = execute_material("data_merge", {"operation": "concat",
        "datasets": ["@input/0", "@input/1"]}, _context(),
        [("first.csv", first), ("second.csv", second)])
    assert concatenated.success, concatenated.error_message
    assert concatenated.structured["result"]["row_count"] == 2

    queried = execute_material("sql_query", {"query":
        "SELECT SUM(CAST(amount AS INTEGER)) AS total FROM sales",
        "tables": {"sales": "@input/0"}}, _context(), [("sales.csv", first)])
    assert queried.success, queried.error_message
    assert queried.structured["result"]["data"][0]["total"] == 4


def test_docread_html_markdown_and_text_smoke():
    cases = (("html_processor", "page.html", b"<html><body><p>Hello HTML</p></body></html>",
              "Hello HTML"),
             ("markdown_processor", "note.md", b"# Hello Markdown\nbody\n", "Hello Markdown"),
             ("text_processor", "note.txt", b"Hello text\n", "Hello text"))
    for tool, filename, content, expected in cases:
        response = execute_material(tool, {"operation": "read", "file_path": "@input/0"},
                                    _context(), [(filename, content)])
        assert response.success, (tool, response.error_message)
        assert expected in response.llm_observation


def test_write_creates_artifact_without_modifying_input():
    source = b"before\n"
    response = execute_material("text_processor", {"operation": "append",
        "file_path": "@input/0", "data": "after\n"}, _context(), [("note.txt", source)])
    assert response.success, response.error_message
    assert len(response.artifacts) == 1
    assert source == b"before\n"
    key = resolve_artifact_key(response.artifacts[0].artifact_id)
    assert b"after" in read_artifact_range(key, 0, 100)
    assert response.artifacts[0].metadata == {"preview": {"kind": "text", "schemaVersion": "v1"}}


def test_generated_markdown_declares_safe_reader_preview():
    from app.material.service import _preview_metadata
    from pathlib import Path
    import tempfile

    with tempfile.TemporaryDirectory() as directory:
        target = Path(directory) / "summary.md"
        target.write_text("# Summary\n", encoding="utf-8")
        preview = _preview_metadata(target, target.name)
    assert preview["preview"] == {"kind": "markdown", "schemaVersion": "v1"}


def test_generated_csv_declares_safe_reader_preview():
    response = execute_material("csv_processor", {"operation": "write",
        "file_path": "@output/summary.csv", "data": [{"name": "Ada"}]},
        _context(), [])
    assert response.success, response.error_message
    assert response.artifacts[0].mime_type == "text/csv"
    assert response.artifacts[0].metadata == {"preview": {"kind": "text", "schemaVersion": "v1"}}


def test_csv_write_requires_controlled_output_path():
    response = execute_material("csv_processor", {"operation": "write",
        "file_path": "@output/table.csv", "data": [{"name": "Ada", "amount": 4}]},
        _context(), [], "java_store")
    assert response.success, response.error_message
    assert len(response.material_outputs) == 1

    denied = execute_material("csv_processor", {"operation": "write",
        "file_path": "@input/0", "data": [{"name": "Ada"}]},
        _context(), [("input.csv", b"name\nBob\n")], "java_store")
    assert not denied.success


def test_unsupported_or_corrupt_file_reports_failure_without_storage_locator():
    response = execute_material("excel_reader", {"file_path": "@input/0"},
                                _context(), [("fake.xlsx", b"not an excel file")])
    assert not response.success
    assert "material-" not in response.llm_observation


def test_legacy_word_tries_libreoffice_when_pyantiword_is_missing(monkeypatch, tmp_path):
    from app.material.docread import word_reader

    source = tmp_path / "legacy.doc"
    source.write_bytes(b"legacy document")
    monkeypatch.setattr(word_reader, "_read_legacy_doc_libreoffice", lambda _path: "Recovered text")
    assert word_reader._read_legacy_doc_binary(source) == ("Recovered text", "libreoffice")
