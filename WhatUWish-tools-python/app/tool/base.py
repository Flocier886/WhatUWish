from abc import ABC, abstractmethod
from pathlib import Path
import re
from typing import Any

from app.runtime.context import clip_text, ensure_workspace_path
from app.runtime.errors import ToolExecutionError
from app.runtime.models import ToolArtifact, ToolExecuteRequest, ToolExecuteResponse


_URL_PATTERN = re.compile(r"https?://\S+", re.IGNORECASE)
_STACK_FRAME = re.compile(r"(?m)^\s+at\s+[\w.$]+\(.*\)\s*$")
_JAVA_SYMBOL = re.compile(r"(?i)\b(?:java|javax|jakarta|org\.springframework|com\.flocier)\.[\w.$]+")


def failure_observation(error_code: str, error_message: str, detail: str | None = None) -> str:
    """T-10b：模型可见失败信封；去掉 URL/堆栈/传输细节，给出下一步。"""
    text = f"{error_message or ''} {detail or ''}"
    lowered = text.lower()
    code = (error_code or "").lower()
    cancelled = False
    if "cancel" in code or "interrupt" in code or any(word in lowered for word in ("cancel", "interrupt")) or "取消" in text or "中断" in text:
        cancelled = True
        reason, next_step = "操作已取消，未完成。", "如需继续，请重新发起。"
    elif "timeout" in code or "timed_out" in code or "timeout" in lowered or "timed out" in lowered or "超时" in text:
        reason, next_step = "操作超时，未完成。", "缩小范围、减少数据量或稍后重试。"
    elif "external_substitution_blocked" in code:
        reason, next_step = "来源边界策略已阻止该工具调用。", "请基于工作区中的已上传文件继续；如文件缺失，请提示用户上传或粘贴。"
    elif "not_found" in code or "missing" in code or any(word in lowered for word in ("not found", "missing", "not_found")) or "未找到" in text or "不存在" in text:
        reason, next_step = "未找到所需资源。", "检查路径、ID 或查询条件后重试；不要重复相同请求。"
    elif "invalid" in code or "argument" in code or "parameter" in code or any(word in lowered for word in ("invalid", "argument", "parameter", "bad request")) or "参数" in text or "无效" in text:
        reason, next_step = "调用参数不正确。", "按工具参数说明修正后重试。"
    elif any(word in code for word in ("upstream", "provider", "denied", "forbidden", "unauthorized",
                                            "unavailable", "storage", "config")) or any(word in lowered for word in ("upstream", "provider", "denied", "forbidden", "unauthorized",
                                          "unavailable", "storage")) or "上游" in text or "拒绝" in text or "不可用" in text:
        reason, next_step = "上游服务拒绝或暂时不可用。", "稍后重试、缩小请求范围或改用其他可用来源。"
    else:
        reason, next_step = "工具执行时出现异常。", "检查输入和运行环境；相同失败不要反复重试。"

    if cancelled:
        # D265：取消原因固定一句；调用方/用户消息放详情，避免同一原因重复两次。
        details: list[str] = []
        clean_message = _clean(error_message or "")
        if clean_message and clean_message != reason:
            details.append(clean_message)
        clean_detail = _clean(detail or "")
        if clean_detail and clean_detail != reason and clean_detail not in details:
            details.append(clean_detail)
        envelope = f"tool_ok=false\n原因：{reason}\n下一步：{next_step}"
        if details:
            envelope += "\n详情：" + " ".join(details)[:240]
        return envelope

    clean_message = _clean(text)
    if clean_message and clean_message != reason:
        reason = f"{reason} {clean_message}"
    envelope = f"tool_ok=false\n原因：{reason}\n下一步：{next_step}"
    clean_detail = _clean(detail or "")
    if clean_detail and clean_detail != clean_message:
        envelope += f"\n详情：{clean_detail[:240]}"
    return envelope


def _clean(value: str) -> str:
    value = _STACK_FRAME.sub(" ", value)
    value = _URL_PATTERN.sub("[链接]", value)
    value = _JAVA_SYMBOL.sub("[内部标识]", value)
    value = re.sub(r"(?i)chunked", " ", value)
    return re.sub(r"\s+", " ", value).strip()


class BasePythonTool(ABC):
    """所有 Python 工具的公共基类。"""

    name: str
    description: str

    @abstractmethod
    def execute(self, request: ToolExecuteRequest) -> ToolExecuteResponse:
        raise NotImplementedError

    def success(
        self,
        output: str,
        structured: dict[str, Any] | None = None,
        artifacts: list[ToolArtifact] | None = None,
        metadata: dict[str, Any] | None = None,
        output_limit: int | None = None,
        *,
        llm_observation: str | None = None,
        ledger_facts: list[dict[str, Any]] | None = None,
        status: str = "success",
    ) -> ToolExecuteResponse:
        """构造统一成功响应，但 observation 与 ledger facts 由具体工具显式提供。"""
        final_output = clip_text(output, output_limit) if output_limit else clip_text(output)
        return ToolExecuteResponse(
            success=True,
            status=status,
            output=final_output,
            llmObservation=llm_observation or final_output,
            structured=structured or {},
            ledgerFacts=ledger_facts or [],
            artifacts=artifacts or [],
            metadata=metadata or {},
        )

    def failure(
        self,
        error_code: str,
        error_message: str,
        *,
        llm_observation: str | None = None,
        ledger_facts: list[dict[str, Any]] | None = None,
    ) -> ToolExecuteResponse:
        """构造统一失败响应，但失败 observation 仍由具体工具决定。"""
        return ToolExecuteResponse(
            success=False,
            status="failed",
            output=error_message,
            llmObservation=llm_observation if (llm_observation or "").lstrip().startswith("tool_ok=false")
            else failure_observation(error_code, error_message, llm_observation),
            structured={},
            ledgerFacts=ledger_facts or [],
            artifacts=[],
            errorCode=error_code,
            errorMessage=error_message,
            metadata={},
        )

    def artifact(
        self,
        name: str,
        artifact_type: str,
        storage_type: str,
        storage_ref: str,
        content_summary: str | None = None,
        *,
        artifact_id: str | None = None,
        artifact_role: str | None = None,
        visibility: str | None = None,
        source_type: str | None = None,
        source_name: str | None = None,
        file_name: str | None = None,
        storage_key: str | None = None,
        download_url: str | None = None,
        preview_url: str | None = None,
        mime_type: str | None = None,
        file_size: int | None = None,
        file_hash: str | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> ToolArtifact:
        """构造统一产物描述。"""
        return ToolArtifact(
            artifactId=artifact_id,
            name=name,
            artifactType=artifact_type,
            artifactRole=artifact_role,
            visibility=visibility,
            sourceType=source_type,
            sourceName=source_name,
            fileName=file_name,
            storageType=storage_type,
            storageRef=storage_ref,
            storageKey=storage_key,
            downloadUrl=download_url,
            previewUrl=preview_url,
            contentSummary=content_summary,
            mimeType=mime_type,
            fileSize=file_size,
            fileHash=file_hash,
            metadata=metadata or {},
        )

    def require_argument(self, arguments: dict[str, Any], key: str) -> str:
        """读取必填字符串参数。"""
        value = arguments.get(key)
        if value is None or (isinstance(value, str) and not value.strip()):
            raise ToolExecutionError("invalid_argument", f"缺少必要参数: {key}")
        return str(value)

    def optional_int_argument(
        self,
        arguments: dict[str, Any],
        key: str,
        default: int,
        min_value: int | None = None,
        max_value: int | None = None,
    ) -> int:
        """读取可选整型参数并做范围校验。"""
        raw_value = arguments.get(key, default)
        try:
            value = int(raw_value)
        except (TypeError, ValueError) as exc:
            raise ToolExecutionError("invalid_argument", f"{key} 必须是整数") from exc
        if min_value is not None and value < min_value:
            raise ToolExecutionError("invalid_argument", f"{key} 不能小于 {min_value}")
        if max_value is not None and value > max_value:
            raise ToolExecutionError("invalid_argument", f"{key} 不能大于 {max_value}")
        return value

    def optional_bool_argument(self, arguments: dict[str, Any], key: str, default: bool = False) -> bool:
        """读取可选布尔参数。"""
        value = arguments.get(key, default)
        if isinstance(value, bool):
            return value
        if isinstance(value, str):
            normalized = value.strip().lower()
            if normalized in {"true", "1", "yes", "y"}:
                return True
            if normalized in {"false", "0", "no", "n"}:
                return False
        raise ToolExecutionError("invalid_argument", f"{key} 必须是布尔值")

    def resolve_workspace_path(self, raw_path: str) -> Path:
        """解析并校验工作区路径。"""
        try:
            return ensure_workspace_path(raw_path)
        except ValueError as exc:
            raise ToolExecutionError("path_not_allowed", "目标路径超出允许的工作区范围") from exc
