"""沿用 master Python 内核的工具描述和参数，覆盖其宽松路径/URI 合同。"""

from __future__ import annotations

from copy import deepcopy
from typing import Any

from app.material.service import _tool

NAMES = (
    "pdf_reader", "pdf_structure", "citation_extractor", "word_reader", "excel_reader",
    "csv_processor", "html_processor", "markdown_processor", "text_processor", "image_ocr",
    "data_clean", "data_merge", "data_transform", "data_aggregate", "data_validate", "sql_query",
)


def catalog() -> dict[str, dict[str, Any]]:
    """生成模型可见 schema；数据集各层只允许内联记录或 Java 已授权的引用。"""
    from app.material.docread.pdf_research import PDFStructureTool, CitationExtractorTool

    special = {"pdf_structure": PDFStructureTool(), "citation_extractor": CitationExtractorTool()}
    result = {}
    for name in NAMES:
        tool = special.get(name)
        if tool is None and name != "image_ocr":
            tool = _tool(name)
        if tool is None:
            schema = {"type": "object", "properties": {
                "file_path": {"type": "string", "description": "本轮图片的 inputs/ 或 outputs/ 相对路径"},
                "lang": {"type": "string", "description": "可选语言提示 ch|en|ch_en"},
                "prompt": {"type": "string", "description": "可选 OCR 指令"}},
                "required": ["file_path"], "additionalProperties": False}
            description = "从图片提取文字。需要服务端 OCR_TYPE 和对应后端配置。"
        else:
            schema = deepcopy(tool.parameters)
            description = tool.description
        properties = schema.get("properties", {})
        for key in ("file_path", "file_path_2", "source_path", "output_path", "output_dir"):
            if key in properties and isinstance(properties[key], dict):
                properties[key]["description"] = (
                    "仅接受本轮 inputs/ 或 outputs/ 相对路径；生成文件写入 outputs/。"
                    if key.startswith("output_") else
                    "仅接受本轮 inputs/ 或 outputs/ 相对路径，或同会话有权限的 Artifact ID。"
                )
        for key in ("artifact", "left_artifact", "right_artifact"):
            if key in properties:
                properties[key] = {"type": "string", "description": "同会话有权限的 Artifact ID，或本轮相对路径"}
        if "datasets" in properties:
            properties["datasets"] = {"type": "array", "items": {"oneOf": [
                {"type": "array", "items": {"type": "object"}},
                {"type": "string"}]}, "description": "内联记录集或授权 Artifact ID/相对路径列表"}
        if "tables" in properties:
            properties["tables"] = {"type": "object", "description": "表名到内联记录集或授权 Artifact ID/相对路径的映射",
                                    "additionalProperties": {"oneOf": [
                                        {"type": "array", "items": {"type": "object"}}, {"type": "string"}]}}
        for key in ("left_data", "right_data"):
            if key in properties:
                properties[key] = {"oneOf": [{"type": "array", "items": {"type": "object"}},
                                               {"type": "string"}],
                                   "description": "内联行记录或本轮相对路径/授权 Artifact ID"}
        if "source_files" in properties or "merge_files" in properties:
            for key in ("source_files", "merge_files"):
                if key in properties:
                    properties[key]["description"] = properties[key].get("description", "") + " 每项必须是本轮相对路径。"
        schema["additionalProperties"] = False
        result[name] = {"description": description, "params": schema}
    return result
