"""内部 LLM 节点共用的 JSON schema 注册表。

这里故意不保存业务提示词。DeepSearch 的每个节点从 ``app.deepsearch.prompts`` 显式提供自己的
方法提示词；本模块只处理 OpenAI-compatible transport 所需的结构协议与安全的字段级修复说明。
"""

from __future__ import annotations

from copy import deepcopy
import re
from typing import Any

from app.research.models import (
    SOURCE_SELECTION_VERSION,
    EvidenceMapping,
    ResearchModel,
    ResearchPlan,
    SourceSelection,
    SufficiencyReview,
)


PROMPT_VERSION = "deepsearch-method.v1"


def _schema(model_type: type[ResearchModel]) -> dict[str, Any]:
    """生成与 Pydantic 校验模型一致的响应 schema，避免运输层复制业务字段定义。"""
    return model_type.model_json_schema(by_alias=True)


SCHEMAS: dict[str, dict[str, Any]] = {
    "plan": {"name": "ResearchPlan.v2", "schema": _schema(ResearchPlan)},
    "select": {"name": SOURCE_SELECTION_VERSION, "schema": _schema(SourceSelection)},
    "ground": {"name": "EvidenceMapping.v2", "schema": _schema(EvidenceMapping)},
    "review": {"name": "SufficiencyReview.v2", "schema": _schema(SufficiencyReview)},
}


def register_schema(stage: str, schema: dict[str, Any]) -> None:
    """允许独立 Rich Tool 注册其最终阶段 schema，而不复制 LLM transport。"""
    if not stage or not isinstance(schema, dict) or not schema.get("name") or not schema.get("schema"):
        raise ValueError("research stage schema must include name and schema")
    SCHEMAS[stage] = schema


def compile_openai_strict_schema(internal_name: str, internal_schema: dict[str, Any]) -> tuple[str, dict[str, Any]]:
    """编译内部 JSON Schema 为严格 OpenAI-compatible Provider 的传输契约。

    内部 schema 是 Pydantic 校验、节点 Prompt 和业务版本协议的权威来源；这里
    只生成请求瞬间使用的深拷贝。不同 Provider 对 strict JSON Schema 的共同
    约束集中在此处处理：合法 schema 名、对象封闭性、全属性 required、无歧义
    的 ``type``，以及不参与响应验证的默认值移除。调用方不得针对单个 stage
    手写补丁或修改内部版本名。
    """
    transport_schema = deepcopy(internal_schema)
    _normalize_strict_schema(transport_schema)
    _assert_strict_transport_schema(transport_schema)
    return _wire_schema_name(internal_name), transport_schema


def _normalize_strict_schema(node: Any) -> None:
    if isinstance(node, list):
        for item in node:
            _normalize_strict_schema(item)
        return
    if not isinstance(node, dict):
        return

    properties = node.get("properties")
    if isinstance(properties, dict):
        node.setdefault("type", "object")
        node["required"] = list(properties.keys())
        node["additionalProperties"] = False
    elif isinstance(node.get("items"), (dict, list)):
        node.setdefault("type", "array")

    if "type" not in node:
        inferred_type = _infer_scalar_type(node.get("const")) if "const" in node else _infer_enum_type(node.get("enum"))
        if inferred_type is not None:
            node["type"] = inferred_type

    # strict 响应要求每个字段都由模型显式给出，default 不再具备验证语义，
    # 且部分兼容 Provider 会拒绝它。内部模型仍保留 default 处理能力。
    node.pop("default", None)
    for child in node.values():
        _normalize_strict_schema(child)


def _infer_scalar_type(value: Any) -> str | None:
    """从 const 值推导 JSON 原生类型，避免手写 Literal Schema 漏写 type。"""
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "boolean"
    if isinstance(value, int):
        return "integer"
    if isinstance(value, float):
        return "number"
    if isinstance(value, str):
        return "string"
    if isinstance(value, list):
        return "array"
    if isinstance(value, dict):
        return "object"
    return None


def _infer_enum_type(values: Any) -> str | list[str] | None:
    if not isinstance(values, list) or not values:
        return None
    types = [_infer_scalar_type(value) for value in values]
    if any(item is None for item in types):
        return None
    unique = list(dict.fromkeys(types))
    return unique[0] if len(unique) == 1 else unique


def _assert_strict_transport_schema(node: Any, path: str = "$") -> None:
    """在发网前验证编译产物，防止 Provider 错误变成运行时试错。"""
    if isinstance(node, list):
        for index, item in enumerate(node):
            _assert_strict_transport_schema(item, f"{path}[{index}]")
        return
    if not isinstance(node, dict):
        return

    properties = node.get("properties")
    if isinstance(properties, dict):
        if node.get("type") != "object":
            raise ValueError(f"strict schema {path} 的 properties 必须属于 object")
        if node.get("required") != list(properties.keys()):
            raise ValueError(f"strict schema {path} 必须将全部 properties 声明为 required")
        if node.get("additionalProperties") is not False:
            raise ValueError(f"strict schema {path} 必须关闭 additionalProperties")
    if "const" in node and "type" not in node:
        raise ValueError(f"strict schema {path} 的 const 必须有可推导的 type")
    if "enum" in node and "type" not in node:
        raise ValueError(f"strict schema {path} 的 enum 必须有可推导的 type")
    for key, child in node.items():
        _assert_strict_transport_schema(child, f"{path}.{key}")


def _wire_schema_name(internal_name: str) -> str:
    """将内部版本名转换为严格 Provider 普遍接受的传输名称。"""
    normalized = re.sub(r"[^a-zA-Z0-9_-]", "_", internal_name).strip("_-")
    return normalized or "research_schema"


def schema_repair_instruction(stage: str, field_errors: list[str]) -> str:
    """只传递字段路径与错误类型，避免网页正文、模型原文或完整 prompt 进入重试请求。"""
    errors = "；".join(field_errors[:6]) or "结构不符合该阶段 schema"
    return (
        f"上一次 {stage} 输出未通过结构校验。仅修复以下字段问题：{errors}。"
        "保留仍然合法的事实；不要创建 sourceId、URL、问题索引或来源结论；只返回完整 JSON 对象。"
    )
