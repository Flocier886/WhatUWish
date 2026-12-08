"""T-25：材料/文档工具的模型可读 observation 投影。

不改 structured/result 原文；只把结果中的关键事实整理成状态、证据与下一步。
"""

from __future__ import annotations

import os
from typing import Any

_DOCGEN = {
    "document_generate",
    "slides_generate",
    "excel_generator",
    "chart_generator",
    "checklist_generate",
    "template_filler",
    "document_template",
    "theme_designer",
}

_SCALAR_KEYS = (
    "page_count",
    "total_pages",
    "row_count",
    "rows_after",
    "rows_before",
    "total_rows",
    "char_count",
    "text_length",
    "content_length",
    "paragraph_count",
    "image_count",
    "sheet_count",
    "count",
    "operation",
    "file_name",
    "fileName",
    "format",
    "output_format",
    "rendered_length",
    "file_size_bytes",
    "message",
)


def project(name: str, result: Any, outputs: list[dict[str, str]] | None = None) -> str:
    outputs = outputs or []
    if name in _DOCGEN:
        return _docgen(name, result, outputs)
    return _material(name, result, outputs)


def _docgen(name: str, result: Any, outputs: list[dict[str, str]]) -> str:
    data = result if isinstance(result, dict) else {}
    lines = [f"文档工具执行完成：{name}"]
    if outputs:
        first = outputs[0]
        lines.append(f"输出文件：{first.get('relativePath') or first.get('fileName') or '已生成'}")
        size = data.get("file_size_bytes")
        if isinstance(size, int):
            lines.append(f"文件大小：{size} 字节")
        fmt = data.get("format") or data.get("output_format")
        if fmt:
            lines.append(f"格式：{fmt}")
        sheets = data.get("sheet_names")
        if isinstance(sheets, list):
            lines.append(f"工作表：{len(sheets)} 个")
        stats = data.get("stats") if isinstance(data.get("stats"), dict) else {}
        if stats:
            pairs = [f"{key}={value}" for key, value in stats.items()
                     if isinstance(value, (str, int, float, bool))][:8]
            if pairs:
                lines.append("统计：" + "，".join(pairs))
        if data.get("rendered_length") is not None:
            lines.append(f"渲染字符：{data.get('rendered_length')}")
    else:
        templates = data.get("templates")
        themes = data.get("themes")
        if isinstance(templates, list):
            lines.append(f"模板操作：{name}（{len(templates)} 个模板）")
            names = [str(item.get("name")) for item in templates[:10]
                     if isinstance(item, dict) and item.get("name")]
            if names:
                lines.append("模板：" + "、".join(names))
        elif isinstance(themes, list):
            lines.append(f"主题操作：{name}（{len(themes)} 个主题）")
            names = [str(item.get("name")) for item in themes[:10]
                     if isinstance(item, dict) and item.get("name")]
            if names:
                lines.append("主题：" + "、".join(names))
        elif data.get("name"):
            lines.append(f"操作对象：{data.get('name')}")
        else:
            lines.append(f"操作状态：{data.get('message') or '完成'}")
        if "deleted" in data:
            lines.append("deleted: " + ("true" if data.get("deleted") else "false"))
    text = _first_text(data)
    for key in ("template", "rendered"):
        if not text and isinstance(data.get(key), dict):
            text = _first_text(data[key])
    if text:
        lines.append("预览：")
        lines.append(text[:800] + ("…" if len(text) > 800 else ""))
    warnings = data.get("warnings")
    if isinstance(warnings, list) and warnings:
        lines.append("警告：" + "；".join(str(item) for item in warnings[:3]))
    lines.append("下一步：如需继续修改，使用生成的 workspace 相对路径；完整结果在 toolResult/structuredOutput。")
    return "\n".join(lines)


def _material(name: str, result: Any, outputs: list[dict[str, str]]) -> str:
    data = result if isinstance(result, dict) else {}
    lines = [f"材料工具执行完成：{name}"]
    operation = data.get("operation")
    if operation:
        lines.append(f"操作：{operation}")
    file_name = data.get("file_name") or data.get("fileName") or data.get("file")
    if file_name:
        lines.append(f"输入文件：{_basename(str(file_name))}")

    metrics = _metrics(data)
    if metrics:
        lines.append("结果：" + "，".join(metrics))
    for key in ("values_filled", "row_count", "total", "deleted"):
        value = _find_scalar(data, key)
        if value is not None:
            if isinstance(value, bool):
                value = "true" if value else "false"
            lines.append(f"{key}: {value}")

    rows = data.get("data")
    if not isinstance(rows, list):
        rows = data.get("rows")
    if not isinstance(rows, list):
        rows = data.get("preview")
    if not isinstance(rows, list):
        rows = data.get("valid_data")
    if isinstance(rows, list) and rows:
        preview_lines = _rows(rows[:5])
        if preview_lines:
            lines.append(f"数据预览（{len(rows)} 行）：")
            lines.extend(preview_lines)
    text = _first_text(data)
    if text:
        lines.append("内容摘录：")
        lines.append(text[:800] + ("…" if len(text) > 800 else ""))
    if data.get("truncated"):
        lines.append("结果已截断；需要更多内容时缩小读取范围或使用已登记产物。")

    if outputs:
        names = [_output_label(item) for item in outputs[:5]]
        lines.append("生成文件：" + "、".join(names) + (" 等" if len(outputs) > 5 else ""))
        lines.append(f"已登记产物：{len(outputs)} 个")
    warnings = data.get("warnings")
    if isinstance(warnings, list) and warnings:
        lines.append("警告：" + "；".join(str(item) for item in warnings[:3]))
    if len(lines) == 1:
        # 没有已知字段时给出有界键值摘要，绝不整段 JSON。
        for key, value in data.items():
            if key in {"data", "preview", "content", "rows", "valid_data", "text", "rendered"}:
                continue
            if isinstance(value, (str, int, float, bool)) and len(str(value)) <= 300:
                lines.append(f"{key}：{value}")
            if len(lines) >= 10:
                break
    lines.append("下一步：使用 workspace 相对路径继续处理；完整结构化结果在 toolResult/structuredOutput。")
    return "\n".join(lines)


def _metrics(data: dict[str, Any]) -> list[str]:
    metrics: list[str] = []
    seen: set[str] = set()
    for key, label in (
        ("page_count", "页数"), ("total_pages", "页数"),
        ("row_count", "行数"), ("rows_after", "行数"), ("rows_before", "行数"),
        ("total_rows", "行数"), ("char_count", "字符数"), ("text_length", "字符数"),
        ("content_length", "字符数"), ("paragraph_count", "段数"),
        ("image_count", "图片数"), ("rendered_length", "字符数"),
    ):
        value = data.get(key)
        if isinstance(value, int) and label not in seen:
            metrics.append(f"{label} {value}")
            seen.add(label)
    sheets = data.get("sheet_names")
    if isinstance(sheets, list):
        metrics.append(f"工作表 {len(sheets)}")
    for key, label in (("tables", "表格"), ("sections", "章节"), ("items", "条目")):
        value = data.get(key)
        if isinstance(value, list) and value:
            metrics.append(f"{label} {len(value)}")
    count = data.get("count")
    if isinstance(count, int) and not metrics:
        metrics.append(f"结果 {count} 项")
    return metrics


def _rows(rows: list[Any]) -> list[str]:
    lines: list[str] = []
    for row in rows:
        if isinstance(row, dict):
            cells = [f"{key}: {value}" for key, value in list(row.items())[:8]]
            lines.append("- " + "，".join(cells))
        elif isinstance(row, (str, int, float, bool)):
            lines.append("- " + str(row))
    return lines


def _find_scalar(value: Any, key: str) -> Any:
    if isinstance(value, dict):
        if key in value and isinstance(value[key], (str, int, float, bool)):
            return value[key]
        for item in value.values():
            found = _find_scalar(item, key)
            if found is not None:
                return found
    elif isinstance(value, list):
        for item in value:
            found = _find_scalar(item, key)
            if found is not None:
                return found
    return None


def _first_text(data: dict[str, Any]) -> str | None:
    for key in ("text", "raw_text", "content", "text_content", "markdown", "html",
                "extracted_text", "rendered", "output", "summary"):
        value = data.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return None


def _output_label(item: dict[str, str]) -> str:
    path = item.get("relativePath") or item.get("fileName") or "已生成文件"
    return _basename(path)


def _basename(value: str) -> str:
    return os.path.basename(value.replace("\\", "/"))
