package com.flocier.domain.agent.ledger.service.replay;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import com.flocier.domain.agent.runtime.event.RuntimeEventToolPresentation;
import com.flocier.domain.agent.runtime.event.ToolEventSummary;
import com.flocier.domain.agent.runtime.agent.tool.canvas.CanvasPublishPresentation;
import com.flocier.domain.agent.runtime.agent.tool.genui.GenUiPresentation;
import com.flocier.domain.agent.ledger.model.entity.ToolInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.model.execution.ExecutionToolInvocation;
import com.flocier.domain.agent.ledger.model.replay.ReplayEntryMetadata;
import com.flocier.domain.agent.ledger.model.replay.ToolReplayEntry;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

/** 普通工具的受控回放投影，不暴露完整 request/response payload。 */
@Component
public class DefaultToolReplayProjector implements ToolReplayProjector {
    @Override
    public boolean supports(String toolName) {
        return true;
    }

    @Override
    public ToolReplayEntry project(ExecutionToolInvocation view, int sequence) {
        ToolInvocationLedgerEntity tool = view.getToolInvocation();
        String observation = observation(tool);
        boolean failed = isFailed(tool.getStatus());
        RuntimeEventToolPresentation.ToolResultView toolResult =
                RuntimeEventToolPresentation.toolResultFromLedger(tool.getResponsePayloadJson());
        return new ToolReplayEntry(
                new ReplayEntryMetadata("tool:" + tool.getToolInvocationId(), sequence,
                        tool.getFinishedAt() == null ? tool.getStartedAt() : tool.getFinishedAt(), tool.getRunId(),
                        view.getAssociation().name().equals("ORPHAN")),
                view.getParentLlmInvocationId(), tool.getToolInvocationId(), tool.getToolCallId(), tool.getStepNo(), tool.getDispatchOrder(),
                tool.getToolName(), tool.getStatus(), view.getAssociation().name(), controlledArguments(tool),
                resultSummary(tool), toolResult.text(), toolResult.truncated(), observation,
                failed ? tool.getErrorCode() : null, failed ? tool.getErrorMessage() : null,
                tool.getStartedAt(), tool.getFinishedAt(),
                failed ? null : presentation(tool));
    }

    /** 与 RuntimeReplayEventMapper.terminalToolStatus 对齐：skipped/partial 不是失败，保留摘要与 presentation。 */
    private boolean isFailed(String status) {
        return !("SUCCESS".equalsIgnoreCase(status) || "SUCCEEDED".equalsIgnoreCase(status)
                || "RECORDED".equalsIgnoreCase(status) || "WAITING_USER_INPUT".equalsIgnoreCase(status)
                || "PARTIAL_SUCCESS".equalsIgnoreCase(status) || "PARTIAL-SUCCESS".equalsIgnoreCase(status)
                || "SKIPPED".equalsIgnoreCase(status));
    }

    private String controlledArguments(ToolInvocationLedgerEntity tool) {
        return ToolEventSummary.arguments(tool.getToolName(), tool.getRequestPayloadJson(), tool.getRequestSummary());
    }

    private String resultSummary(ToolInvocationLedgerEntity tool) {
        if (tool.getExt() == null) {
            return null;
        }
        Object value = tool.getExt().get("resultSummary");
        return value == null ? null : String.valueOf(value);
    }

    private java.util.Map<String, Object> presentation(ToolInvocationLedgerEntity tool) {
        if ("canvas_publish".equals(tool.getToolName()))
            return CanvasPublishPresentation.fromLedger(tool.getResponsePayloadJson());
        return GenUiPresentation.fromLedger(tool.getToolName(), tool.getResponsePayloadJson());
    }

    private String observation(ToolInvocationLedgerEntity tool) {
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
}
