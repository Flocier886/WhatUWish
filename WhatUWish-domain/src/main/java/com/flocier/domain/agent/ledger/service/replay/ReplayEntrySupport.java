package com.flocier.domain.agent.ledger.service.replay;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import com.flocier.domain.agent.ledger.model.entity.ToolInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.model.execution.ExecutionToolInvocation;
import com.flocier.domain.agent.ledger.model.replay.ReplayEntryMetadata;
import com.flocier.domain.agent.ledger.model.replay.ToolReplayEntry;
import com.flocier.domain.agent.runtime.event.RuntimeEventToolPresentation;
import com.flocier.domain.agent.runtime.event.ToolEventSummary;
import org.springframework.util.StringUtils;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 专用回放投影器的共用骨架。
 *
 * <p>元数据、arguments/resultSummary/observation 与默认投影保持同一口径；专用投影只替换
 * 受控 toolResult 的结构化内容，不改顺序、关联或失败语义。</p>
 */
final class ReplayEntrySupport {

    private ReplayEntrySupport() {
    }

    static ReplayEntryMetadata metadata(ExecutionToolInvocation view, int sequence) {
        ToolInvocationLedgerEntity tool = view.getToolInvocation();
        return new ReplayEntryMetadata("tool:" + tool.getToolInvocationId(), sequence,
                tool.getFinishedAt() == null ? tool.getStartedAt() : tool.getFinishedAt(), tool.getRunId(),
                "ORPHAN".equals(view.getAssociation().name()));
    }

    static ToolReplayEntry entry(ExecutionToolInvocation view, int sequence, String resultSummary,
                                 String toolResult, boolean toolResultTruncated,
                                 Map<String, Object> presentation) {
        ToolInvocationLedgerEntity tool = view.getToolInvocation();
        boolean failed = failed(tool.getStatus());
        return new ToolReplayEntry(metadata(view, sequence), view.getParentLlmInvocationId(),
                tool.getToolInvocationId(), tool.getToolCallId(), tool.getStepNo(), tool.getDispatchOrder(),
                tool.getToolName(), tool.getStatus(), view.getAssociation().name(), arguments(tool),
                resultSummary, toolResult, toolResultTruncated, observation(tool),
                failed ? tool.getErrorCode() : null, failed ? tool.getErrorMessage() : null,
                tool.getStartedAt(), tool.getFinishedAt(), presentation);
    }

    static String arguments(ToolInvocationLedgerEntity tool) {
        return ToolEventSummary.arguments(tool.getToolName(), tool.getRequestPayloadJson(), tool.getRequestSummary());
    }

    static String resultSummary(ToolInvocationLedgerEntity tool) {
        if (tool.getExt() == null) {
            return null;
        }
        Object value = tool.getExt().get("resultSummary");
        return value == null ? null : String.valueOf(value);
    }

    static String observation(ToolInvocationLedgerEntity tool) {
        try {
            JSONObject response = JSON.parseObject(tool.getResponsePayloadJson());
            if (response != null && StringUtils.hasText(response.getString("llmObservation"))) {
                return response.getString("llmObservation");
            }
        } catch (RuntimeException ignored) {
            // 历史 payload 不可读时受控降级为摘要字段。
        }
        return tool.getResponseSummary();
    }

    /** 与 RuntimeReplayEventMapper.terminalToolStatus 对齐：skipped/partial 不是失败。 */
    static boolean failed(String status) {
        return !("SUCCESS".equalsIgnoreCase(status) || "SUCCEEDED".equalsIgnoreCase(status)
                || "RECORDED".equalsIgnoreCase(status) || "WAITING_USER_INPUT".equalsIgnoreCase(status)
                || "PARTIAL_SUCCESS".equalsIgnoreCase(status) || "PARTIAL-SUCCESS".equalsIgnoreCase(status)
                || "SKIPPED".equalsIgnoreCase(status));
    }

    /** 读取 responsePayloadJson.result；缺字段/坏 JSON/非对象返回 null，由调用方回退默认投影。 */
    static Map<String, Object> resultObject(ToolInvocationLedgerEntity tool) {
        if (tool == null || !StringUtils.hasText(tool.getResponsePayloadJson())) {
            return null;
        }
        try {
            JSONObject payload = JSON.parseObject(tool.getResponsePayloadJson());
            Object result = payload == null ? null : payload.get("result");
            if (!(result instanceof Map<?, ?> map) || map.isEmpty()) {
                return null;
            }
            Map<String, Object> copy = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                if (entry.getKey() != null) {
                    copy.put(String.valueOf(entry.getKey()), entry.getValue());
                }
            }
            return copy;
        } catch (RuntimeException ignored) {
            return null;
        }
    }

    /** 把受控结果转为 display-safe 文本；与实时 toolResult 使用同一脱敏/截断口径。 */
    static RuntimeEventToolPresentation.ToolResultView controlledResult(Map<String, Object> result) {
        if (result == null || result.isEmpty()) {
            return RuntimeEventToolPresentation.ToolResultView.EMPTY;
        }
        return RuntimeEventToolPresentation.toolResult(result);
    }

    static String text(Object value) {
        return value == null ? null : String.valueOf(value);
    }

    static String clipped(String value, int max) {
        if (value == null || value.length() <= max) {
            return value;
        }
        return value.substring(0, max);
    }

    /** 绝对路径只保留最后一段文件名；调用方先确认输入是绝对路径。 */
    static String basename(String normalized) {
        if (normalized == null) {
            return null;
        }
        int slash = normalized.lastIndexOf('/');
        String basename = slash >= 0 ? normalized.substring(slash + 1) : normalized;
        return basename.isBlank() ? null : basename;
    }
}
