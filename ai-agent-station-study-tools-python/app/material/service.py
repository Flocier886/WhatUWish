"""在独立临时目录运行 master 材料内核；仅接收 Java 授权交付的字节。"""

from __future__ import annotations

import json
import base64
import os
import re
import shutil
import tempfile
import zipfile
from pathlib import Path
from typing import Any

from app.material.docread._compat import ToolContext, ToolResult
from app.runtime.artifact_storage import _guess_artifact_mime, persist_file, remove_unregistered_artifact
from app.runtime.models import ToolArtifact, ToolContext as RuntimeToolContext, ToolExecuteResponse

_MAX_INPUT = 32 * 1024 * 1024
_MAX_TOTAL = 64 * 1024 * 1024
_MAX_OUTPUT = 32 * 1024 * 1024
_MAX_OUTPUT_TOTAL = 64 * 1024 * 1024
_MAX_EXPANDED = 128 * 1024 * 1024
_MAX_XLSX_CELLS = 200_000
_MAX_PDF_PAGES = 200
_MAX_RESULT = 16_000
_TOKEN = re.compile(r"^@input/([0-9]+)$")
_OUTPUT = re.compile(r"^@output/([A-Za-z0-9_./-]+)$")
_PATH_KEYS = frozenset({"file_path", "file_path_2", "source_path", "source_files", "merge_files", "output_path", "output_dir", "artifact", "left_artifact", "right_artifact", "datasets", "tables", "data", "left_data", "right_data"})
_WRITE_OPERATIONS = {
    "text_processor": {"write", "append", "prepend", "insert", "replace", "transform", "join"},
    "markdown_processor": {"write", "create", "append", "prepend", "insert_section",
                           "replace_section", "delete_section", "format", "build_table",
                           "build_list", "merge", "template"},
    "csv_processor": {"write"},
}


def _preview_metadata(path: Path, file_name: str) -> dict[str, Any]:
    """只对验证过格式和内容的文件声明 Reader 预览；其他文件保持下载。"""
    mime = _guess_artifact_mime(file_name)
    size = path.stat().st_size
    kind: str | None = None
    if mime in {"text/markdown", "text/html", "text/plain", "text/csv"} and size <= 64 * 1024:
        content = path.read_bytes()
        if b"\x00" not in content:
            try:
                content.decode("utf-8")
                kind = {"text/markdown": "markdown", "text/html": "html"}.get(mime, "text")
            except UnicodeDecodeError:
                pass
    elif mime in {"image/png", "image/jpeg", "image/gif", "image/bmp", "image/webp"} and size <= 20 * 1024 * 1024:
        with path.open("rb") as handle:
            header = handle.read(16)
        signatures = {
            "image/png": header.startswith(b"\x89PNG\r\n\x1a\n"),
            "image/jpeg": header.startswith(b"\xff\xd8\xff"),
            "image/gif": header.startswith((b"GIF87a", b"GIF89a")),
            "image/bmp": header.startswith(b"BM"),
            "image/webp": header.startswith(b"RIFF") and header[8:12] == b"WEBP",
        }
        if signatures[mime]:
            kind = "image"
    return {"preview": {"kind": kind, "schemaVersion": "v1"}} if kind else {}


def _tool(name: str):
    """延迟加载解析内核，缺少 OCR 依赖不会阻断其余十五个工具。"""
    from app.material.docread.csv_processor import CSVProcessorTool
    from app.material.docread.excel_reader import ExcelReaderTool
    from app.material.docread.html_processor import HTMLProcessorTool
    from app.material.docread.markdown_processor import MarkdownProcessorTool
    from app.material.docread.pdf_reader import PDFReaderTool
    from app.material.docread.text_processor import TextFileProcessorTool
    from app.material.docread.word_reader import WordReaderTool
    from app.material.dataprep.data_aggregate import DataAggregateTool
    from app.material.dataprep.data_clean import DataCleanTool
    from app.material.dataprep.data_merge import DataMergeTool
    from app.material.dataprep.data_transform import DataTransformTool
    from app.material.dataprep.data_validate import DataValidateTool
    from app.material.dataprep.sql_query import SQLQueryTool

    classes = (CSVProcessorTool, ExcelReaderTool, HTMLProcessorTool, MarkdownProcessorTool,
               PDFReaderTool, TextFileProcessorTool, WordReaderTool, DataAggregateTool,
               DataCleanTool, DataMergeTool, DataTransformTool, DataValidateTool, SQLQueryTool)
    for cls in classes:
        if cls.name == name:
            return cls()
    if name in {"pdf_structure", "citation_extractor", "image_ocr"}:
        return name
    raise ValueError("未知材料工具")


def _resolve(value: Any, key: str, inputs: dict[str, Path], output_root: Path, mutate_source: bool) -> Any:
    """参数中的文件引用必须由服务内令牌定位，拒绝调用方自行构造路径。"""
    if isinstance(value, list):
        if key == "artifact" and all(isinstance(row, dict) for row in value):
            return value
        if key in {"data", "left_data", "right_data"} and all(isinstance(row, dict) for row in value):
            return value
        return [_resolve(item, key, inputs, output_root, mutate_source) for item in value]
    if isinstance(value, dict):
        if key == "tables":
            return {name: _resolve(item, "artifact", inputs, output_root, False) for name, item in value.items()}
        if _has_locator(value):
            raise ValueError("材料输入不接受 URI 或存储定位信息")
        if key in {"artifact", "left_artifact", "right_artifact", "datasets"}:
            raise ValueError("材料输入需使用已授权的文件引用或内联行记录")
        if key in {"data", "left_data", "right_data", "datasets"}:
            return value
        return {name: _resolve(item, name, inputs, output_root, mutate_source) for name, item in value.items()}
    if not isinstance(value, str):
        return value
    match = _TOKEN.fullmatch(value)
    if match:
        path = inputs.get(match.group(1))
        if path is None:
            raise ValueError("材料输入令牌未对应已交付文件")
        if key == "file_path" and mutate_source:
            writable = output_root / path.name
            shutil.copyfile(path, writable)
            return str(writable)
        return str(path)
    match = _OUTPUT.fullmatch(value)
    if match and key in {"output_path", "output_dir", "file_path"}:
        relative = Path(match.group(1))
        if ".." in relative.parts or relative.is_absolute():
            raise ValueError("输出路径越界")
        target = (output_root / relative).resolve()
        if not target.is_relative_to(output_root):
            raise ValueError("输出路径越界")
        target.parent.mkdir(parents=True, exist_ok=True)
        return str(target)
    if key in _PATH_KEYS:
        raise ValueError("材料文件参数需要 Java 侧授权后的引用")
    return value


def _has_locator(value: Any) -> bool:
    """拒绝嵌套对象伪造私有定位，尤其是 SQL 命名表与左右数据集。"""
    if isinstance(value, dict):
        return any(key in {"uri", "storageKey", "storageType", "storageRef", "artifactId"}
                   or _has_locator(item) for key, item in value.items())
    if isinstance(value, list):
        return any(_has_locator(item) for item in value)
    return False


def _sanitize(value: Any, root: Path) -> Any:
    """剥离内核返回的临时绝对路径，保留页码、行数和样例等决策信息。"""
    if isinstance(value, dict):
        return {key: _sanitize(item, root) for key, item in value.items()
                if key not in {"uri", "storageKey", "storageRef", "workspace_root"}}
    if isinstance(value, list):
        return [_sanitize(item, root) for item in value[:200]]
    if isinstance(value, str):
        if value.startswith("file://"):
            value = value[7:]
        value = value.replace(str(root), "[运行临时目录]")
        if re.search(r"(?:[A-Za-z]:[/\\]|file://|minio://|s3://)", value):
            return "[内部路径已隐藏]"
        return value[:_MAX_RESULT]
    return value


def _check_expansion(name: str, clean: dict[str, Any]) -> None:
    """在进入 master 解析循环前约束高压缩比 OOXML 和超大页数。"""
    if name == "excel_reader":
        path = Path(clean["file_path"])
        if path.suffix.lower() in {".xlsx", ".xlsm"} and zipfile.is_zipfile(path):
            with zipfile.ZipFile(path) as package:
                if sum(item.file_size for item in package.infolist()) > _MAX_EXPANDED:
                    raise ValueError("Excel 解压展开量超过材料预算")
        from openpyxl import load_workbook
        workbook = load_workbook(path, read_only=True, data_only=True)
        try:
            sheet_name = clean.get("sheet_name")
            sheet = workbook[sheet_name] if sheet_name else workbook.worksheets[int(clean.get("sheet_index", 0))]
            cell_range = clean.get("cell_range")
            if cell_range:
                from openpyxl.utils import range_boundaries
                first_col, first_row, last_col, last_row = range_boundaries(cell_range)
                cells = (last_col - first_col + 1) * (last_row - first_row + 1)
            else:
                cells = sheet.max_row * sheet.max_column
            if cells > _MAX_XLSX_CELLS:
                raise ValueError("Excel 读取范围超过 20 万单元格，请指定 cell_range")
        finally:
            workbook.close()
    if name in {"pdf_reader", "pdf_structure", "citation_extractor"}:
        import fitz
        path = clean.get("file_path")
        if path:
            with fitz.open(path) as document:
                if len(document) > _MAX_PDF_PAGES:
                    raise ValueError("PDF 页数超过材料预算，请拆分文件")


def execute_material(name: str, arguments: dict[str, Any], context: RuntimeToolContext,
                     delivered: list[tuple[str, bytes]], output_transport: str = "python_store") -> ToolExecuteResponse:
    """将授权字节映射到 master 工具，再把新文件持久化为正式 Artifact。"""
    produced: list[ToolArtifact] = []
    try:
        tool = _tool(name)
        if output_transport not in {"python_store", "java_store"}:
            raise ValueError("材料输出交付模式无效")
        total = sum(len(data) for _, data in delivered)
        if total > _MAX_TOTAL or any(not data or len(data) > _MAX_INPUT for _, data in delivered):
            raise ValueError("材料输入超过大小预算或为空")
        with tempfile.TemporaryDirectory(prefix="material-") as temporary:
            root = Path(temporary).resolve()
            input_root, output_root = root / "inputs", root / "outputs"
            input_root.mkdir()
            output_root.mkdir()
            inputs: dict[str, Path] = {}
            for index, (name_hint, content) in enumerate(delivered):
                safe_suffix = Path(name_hint).suffix.lower()
                if not re.fullmatch(r"\.[a-z0-9]{1,12}", safe_suffix):
                    safe_suffix = ".bin"
                target = input_root / f"{index}{safe_suffix}"
                target.write_bytes(content)
                inputs[str(index)] = target
            operation = str(arguments.get("operation") or "read").lower()
            mutate_source = operation in _WRITE_OPERATIONS.get(name, set())
            if name == "csv_processor" and operation == "write" and str(arguments.get("file_path", "")).startswith("@input/"):
                raise ValueError("CSV 写入目标必须是 outputs/ 下的文件")
            clean = {}
            for key, value in arguments.items():
                # 文本/CSV 写入的 data 是正文或行记录，只有 dataprep 的同名字段才是文件引用。
                if key == "data" and name in {"text_processor", "csv_processor"}:
                    clean[key] = value
                else:
                    clean[key] = _resolve(value, key, inputs, output_root, mutate_source)
            if name == "pdf_reader":
                from app.material.docread.pdf_reader import normalize_pdf_reader_params
                clean = normalize_pdf_reader_params(clean)
                if clean.get("operation") == "merge" and "file_path" not in clean:
                    merged = clean.get("merge_files") or []
                    if merged:
                        clean["file_path"] = merged[0]
                if clean.get("operation") in {"extract_images", "convert_to_images", "split"} and not clean.get("file_path"):
                    raise ValueError("PDF 生成操作需要明确的已授权输入文件")
                if clean.get("operation") in {"extract_images", "convert_to_images", "split"}:
                    clean.setdefault("output_dir", str(output_root / "pdf_pages"))
                if clean.get("operation") in {"merge", "extract_pages"}:
                    clean.setdefault("output_path", str(output_root / (
                        "merged.pdf" if clean.get("operation") == "merge" else "extracted.pdf")))
            if name == "csv_processor" and operation == "write" and "file_path" not in clean:
                raise ValueError("CSV 写入需要指定 outputs/ 下的目标文件")
            if name == "sql_query":
                query = str(clean.get("query") or "")
                if ";" in query or not re.match(r"^\s*(SELECT|WITH)\b", query, re.I):
                    raise ValueError("SQL 仅允许单条只读 SELECT/CTE 查询")
            if name in {"excel_reader", "pdf_reader", "pdf_structure", "citation_extractor"}:
                _check_expansion(name, clean)
            kernel_context = ToolContext(session_id=context.session_id, request_id=context.request_id,
                                         temp_dir=str(output_root), extra={"temp_dir": str(output_root)})
            if name == "pdf_structure":
                from app.material.docread.pdf_research_core import extract_structure
                result = extract_structure(clean["file_path"])
            elif name == "citation_extractor":
                from app.material.docread.pdf_research_core import extract_citations
                citations = extract_citations(clean["file_path"])
                result = {"citations": citations, "count": len(citations)}
            elif name == "image_ocr":
                from app.material.docread.image_ocr import run_image_ocr_sync
                result = run_image_ocr_sync(clean["file_path"], prompt=clean.get("prompt"), lang=clean.get("lang"))
            else:
                result = tool.execute_sync(clean, kernel_context)
            if isinstance(result, ToolResult):
                if not result.success:
                    raise ValueError(result.error or "材料解析失败")
                result = result.data
            # 内联表格不得因 observation 截断而被当作完整结果；转为可续用 spill。
            if name.startswith("data_") or name == "sql_query":
                if isinstance(result, dict) and isinstance(result.get("data"), (list, dict)):
                    estimated = len(json.dumps(result, ensure_ascii=False, default=str))
                    if estimated > _MAX_RESULT:
                        from app.material.dataprep._data.records import emit_records
                        records = result["data"]
                        if isinstance(records, dict):
                            columns = list(records)
                            if not all(isinstance(records[key], list) for key in columns):
                                raise ValueError("列式数据结果格式无效，无法安全持久化")
                            lengths = {len(records[key]) for key in columns}
                            if len(lengths) > 1:
                                raise ValueError("列式数据结果长度不一致，无法安全持久化")
                            records = [dict(zip(columns, values)) for values in zip(*(records[key] for key in columns))]
                        if not all(isinstance(row, dict) for row in records):
                            raise ValueError("行记录结果格式无效，无法安全持久化")
                        envelope = emit_records(records, kernel_context, op_name=name, force_spill=True)
                        result.update(envelope.to_dict())
                        result["data"] = None
                if isinstance(result, dict) and isinstance(result.get("valid_data"), list):
                    valid_rows = result["valid_data"]
                    if len(json.dumps(valid_rows, ensure_ascii=False, default=str)) > _MAX_RESULT:
                        from app.material.dataprep._data.records import emit_records
                        envelope = emit_records(valid_rows, kernel_context,
                                                op_name="data_validate_valid", force_spill=True)
                        result["valid_artifact"] = envelope.artifact.to_dict()
                        result["valid_preview"] = _sanitize(valid_rows[:10], root)
                        result.pop("valid_data", None)
                if isinstance(result, dict) and isinstance(result.get("preview"), list):
                    # 上游默认预览可包含超长单元格；模型只看有界样例，完整行仍在 spill 文件。
                    result["preview"] = _sanitize(result["preview"][:10], root)
            material_outputs: list[dict[str, str]] = []
            # 同名文件可以位于不同子目录；结果路径必须对应实际持久化对象，而非按 basename 猜测。
            stored_by_path: dict[Path, ToolArtifact | dict[str, str]] = {}
            # 输出仅从隔离 outputs 目录收集；输入副本即使被内核改写也不回写原文件。
            output_bytes = 0
            for path in sorted(output_root.rglob("*")):
                if path.is_symlink():
                    raise ValueError("生成文件包含符号链接")
                if not path.is_file():
                    continue
                size = path.stat().st_size
                output_bytes += size
                if len(produced) + len(material_outputs) >= 40 or size == 0 or size > _MAX_OUTPUT or output_bytes > _MAX_OUTPUT_TOTAL:
                    raise ValueError("生成文件超出数量或大小预算")
                if output_transport == "java_store":
                    # Python/Java 可在不同主机：Local 字节只在可信响应中回传，由 Java 写入本机 Store。
                    import uuid
                    artifact_id = uuid.uuid4().hex
                    material_outputs.append({"artifactId": artifact_id, "fileName": path.name,
                                             "contentBase64": base64.b64encode(path.read_bytes()).decode("ascii")})
                    stored_by_path[path.resolve()] = material_outputs[-1]
                else:
                    stored = persist_file(path, path.name, context)
                    # 存储成功后立即纳入补偿清单；后续预览判定或响应映射失败仍要清理新对象。
                    produced.append(ToolArtifact(artifactId=stored.artifact_id, name=stored.file_name,
                                                 artifactType="file", artifactRole="output", visibility="visible",
                                                 sourceType="material_tool", sourceName=name,
                                                 fileName=stored.file_name, storageType=stored.storage_type,
                                                 storageRef=stored.storage_ref, storageKey=stored.storage_key,
                                                 contentSummary=f"{name} 生成文件", mimeType=stored.mime_type,
                                                 fileSize=stored.file_size, fileHash=stored.file_hash))
                    produced[-1].metadata = _preview_metadata(path, stored.file_name)
                    stored_by_path[path.resolve()] = produced[-1]
            if isinstance(result, dict):
                # 校验 spill 确已进入正式存储；不能因匹配失败而丢弃 URI 后假报成功。
                for field in ("artifact", "valid_artifact"):
                    ref = result.get(field)
                    if not isinstance(ref, dict) or "uri" not in ref:
                        continue
                    spill = ref["uri"]
                    if not isinstance(spill, str) or not spill.startswith("file://"):
                        raise ValueError("数据处理结果未使用受控 spill 文件")
                    path = Path(spill[7:]).resolve()
                    if not path.is_relative_to(output_root) or not path.is_file():
                        raise ValueError("数据处理 spill 文件不在受控目录")
                    matching = stored_by_path.get(path)
                    if matching is None:
                        raise ValueError("数据处理 spill 文件未能持久化")
                    result[field] = {"artifactId": (matching.artifact_id if isinstance(matching, ToolArtifact)
                                                     else matching["artifactId"]),
                                     "kind": ref.get("kind", "jsonl")}
            safe = _sanitize(result, root)
            encoded = json.dumps(safe, ensure_ascii=False, default=str)
            observation = encoded[:_MAX_RESULT]
            if len(encoded) > _MAX_RESULT:
                observation += f"…[结果已截断，原长度 {len(encoded)} 字符；请缩小读取范围或使用已登记 Artifact 继续处理]"
            output_ids = [a.artifact_id for a in produced] + [item["artifactId"] for item in material_outputs]
            if output_ids:
                observation += "\n生成的 Artifact ID: " + ", ".join(output_ids)
                observation += "\n可将上述 Artifact ID 作为后续材料或数据工具的 artifact 参数继续使用。"
            summary = safe if len(encoded) <= _MAX_RESULT else _bounded_summary(safe)
            return ToolExecuteResponse(success=True, output=observation, llmObservation=observation,
                                       structured={"result": summary},
                                       artifacts=produced, materialOutputs=material_outputs)
    except Exception as exc:
        # 未返回 Java 的对象不会被登记；逐一补偿本次已持久化的产物。
        for artifact in produced:
            try:
                remove_unregistered_artifact(artifact.storage_key, artifact.storage_type)
            except Exception:
                pass
        # 不向模型或客户端泄露真实路径、凭据及内部异常栈。
        message = str(exc)
        if os.path.isabs(message) or "material-" in message:
            message = "材料解析失败，请检查文件格式、参数与服务依赖"
        return ToolExecuteResponse(success=False, status="failed", output=message,
                                   llmObservation=message, errorCode="material_tool_failed",
                                   errorMessage=message)


def _bounded_summary(result: Any) -> dict[str, Any]:
    """长结果保留可续用身份与定位规模，不向 Ledger 写入无界结构化正文。"""
    summary: dict[str, Any] = {"truncated": True}
    if isinstance(result, dict):
        for key in ("artifact", "valid_artifact", "row_count", "rows_before", "rows_after",
                    "page_count", "total_pages", "file_name", "operation", "spilled"):
            if key in result and len(json.dumps(result[key], ensure_ascii=False, default=str)) <= 2000:
                summary[key] = result[key]
    return summary
