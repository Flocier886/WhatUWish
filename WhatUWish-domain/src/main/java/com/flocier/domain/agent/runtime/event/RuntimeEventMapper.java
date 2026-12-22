package com.flocier.domain.agent.runtime.event;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.agent.tool.canvas.CanvasPublishPresentation;
import com.flocier.domain.agent.runtime.agent.tool.genui.GenUiPresentation;
import com.flocier.types.artifact.model.ArtifactAccessState;
import com.flocier.domain.agent.artifact.content.ArtifactDeliveryFile;
import com.flocier.domain.agent.artifact.content.ArtifactDeliveryFileMapper;
import com.flocier.domain.agent.artifact.view.ArtifactViewFactory;
import com.flocier.domain.agent.runtime.llm.LlmResponse;
import com.flocier.domain.agent.ledger.adapter.repository.IRunLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.LlmInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.ToolInvocationLedgerEntity;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRepository;
import lombok.extern.slf4j.Slf4j;
import org.apache.commons.lang3.StringUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;

/** 将已确认 ledger 事实映射为前端可消费的安全事件草稿。 */
@Slf4j
@Component
public class RuntimeEventMapper {

    /** HITL 关闭时不查未迁移的表，旧桌面等待保持原 payload。 */
    @Value("${hitl.enabled:false}")
    private boolean hitlEnabled;
    @Autowired(required = false)
    private UserInputRequestRepository userInputRequestRepository;
    /** 产物溯源需要 Run 的任务原文；测试直接构造时保持 null。 */
    @Autowired(required = false)
    private IRunLedgerRepository runLedgerRepository;

    public RuntimeEventDraft runStarted(RunLedgerEntity run, AgentContext context) {
        return draft(RuntimeEventType.RUN_STARTED, run, run.getStartedAt(),
                new RunStartedPayload("RUNNING", context == null ? null : context.getTask()));
    }

    public RuntimeEventDraft runFinished(RunLedgerEntity run) {
        return runFinished(run, List.of());
    }

    public RuntimeEventDraft runFinished(RunLedgerEntity run, List<String> artifactIds) {
        return runFinished(run, artifactIds, null);
    }

    public RuntimeEventDraft runFinished(RunLedgerEntity run, List<String> artifactIds, String primaryArtifactId) {
        if ("WAITING_USER_INPUT".equalsIgnoreCase(run.getStatus()))
            return draft(RuntimeEventType.RUN_WAITING_USER_INPUT, run, run.getFinishedAt(), waitingUserInputPayload(run));
        if ("CANCELLED".equalsIgnoreCase(run.getStatus())) {
            return draft(RuntimeEventType.RUN_CANCELLED, run, run.getFinishedAt(),
                    new RunCancelledPayload("CANCELLED",
                            firstNonBlank(run.getErrorMessage(), run.getSummary(), "运行已由用户停止")));
        }
        boolean failed = "FAILED".equalsIgnoreCase(run.getStatus());
        if (failed) {
            return draft(RuntimeEventType.RUN_FAILED, run, run.getFinishedAt(),
                    new RunFailedPayload("FAILED", run.getErrorCode(), firstNonBlank(run.getErrorMessage(), "运行失败")));
        }
        return draft(RuntimeEventType.RUN_COMPLETED, run, run.getFinishedAt(),
                new RunCompletedPayload("COMPLETED", RuntimeEventToolPresentation.summary(
                        firstNonBlank(run.getSummary(), "运行完成")), artifactIds, null, primaryArtifactId));
    }

    public RuntimeEventDraft llmResponse(LlmInvocationLedgerEntity invocation, LlmResponse response) {
        return llmResponse(invocation, response == null ? null : response.getText());
    }

    public RuntimeEventDraft llmResponse(LlmInvocationLedgerEntity invocation, String text) {
        return llmResponse(invocation, text, null);
    }

    /** toolCallCount 为 null 表示旧调用未知；空正文由调用方决定是否发布。 */
    public RuntimeEventDraft llmResponse(LlmInvocationLedgerEntity invocation, String text, Integer toolCallCount) {
        return new RuntimeEventDraft(RuntimeEventType.LLM_RESPONSE, instant(invocation.getFinishedAt()),
                invocation.getSessionId(), invocation.getRunId(), invocation.getRequestId(),
                agentId(invocation.getExt()), new LlmResponsePayload(invocation.getLlmInvocationId(), invocation.getStepNo(),
                invocation.getModel(), invocation.getScene(), RuntimeEventToolPresentation.summary(
                        firstNonBlank(text, invocation.getResponseSummary())), toolCallCount));
    }

    /** reasoning 是独立事件，scene 固定为 llm_reasoning；与 LLM_RESPONSE 共用 invocation 身份。 */
    public RuntimeEventDraft llmReasoning(LlmInvocationLedgerEntity invocation, String reasoning) {
        return new RuntimeEventDraft(RuntimeEventType.LLM_REASONING, instant(invocation.getFinishedAt()),
                invocation.getSessionId(), invocation.getRunId(), invocation.getRequestId(),
                agentId(invocation.getExt()), new LlmResponsePayload(invocation.getLlmInvocationId(), invocation.getStepNo(),
                        invocation.getModel(), "llm_reasoning", RuntimeEventToolPresentation.summary(reasoning),
                        null, invocationDurationMs(invocation)));
    }

    /**
     * 思考耗时取 invocation 的 startedAt/finishedAt 实测差值；任一端缺失或时钟倒挂返回 null，
     * 不用 0 冒充未知。LLM_RESPONSE 继续使用旧构造，不携带 durationMs。
     */
    private Long invocationDurationMs(LlmInvocationLedgerEntity invocation) {
        if (invocation == null || invocation.getStartedAt() == null || invocation.getFinishedAt() == null) {
            return null;
        }
        long duration = Duration.between(invocation.getStartedAt(), invocation.getFinishedAt()).toMillis();
        return duration < 0L ? null : duration;
    }

    /**
     * 实测用量快照：只有 provider 返回 promptTokens 时才发布；不使用估算值冒充 measured。
     */
    public RuntimeEventDraft contextUsage(LlmInvocationLedgerEntity invocation) {
        if (invocation == null || invocation.getInputTokens() == null) {
            return null;
        }
        String cacheStatus = invocation.getCacheStatus() != null
                ? invocation.getCacheStatus()
                : (invocation.getCachedPromptTokens() != null
                ? ContextUsagePayload.CACHE_REPORTED : ContextUsagePayload.CACHE_NOT_SUPPORTED);
        return new RuntimeEventDraft(RuntimeEventType.CONTEXT_USAGE, instant(invocation.getFinishedAt()),
                invocation.getSessionId(), invocation.getRunId(), invocation.getRequestId(),
                agentId(invocation.getExt()),
                new ContextUsagePayload(invocation.getInputTokens(), invocation.getOutputTokens(),
                        invocation.getMaxTokens(), invocation.getInputTokens(),
                        ContextUsagePayload.SOURCE_MEASURED, cacheStatus));
    }

    /** 重试/切换备用模型事件；身份来自调用方 attributes，缺失时由发布方丢弃。 */
    public RuntimeEventDraft llmRetry(Map<String, Object> attributes, String modelAlias, int attempt,
                                      int maxAttempts, long delayMs, String errorCode) {
        Map<String, Object> values = attributes == null ? Map.of() : attributes;
        return new RuntimeEventDraft(RuntimeEventType.LLM_RETRY, Instant.now(),
                stringAttr(values, "sessionId"), stringAttr(values, "runId"),
                stringAttr(values, "requestId"), stringAttr(values, "agentId"),
                new LlmRetryPayload(attempt, maxAttempts, delayMs, errorCode, modelAlias));
    }

    /** 最终失败模型步骤；失败行已落账本，事件只带稳定错误码与真实耗时。 */
    public RuntimeEventDraft llmFailed(LlmInvocationLedgerEntity invocation) {
        if (invocation == null) {
            return null;
        }
        return new RuntimeEventDraft(RuntimeEventType.LLM_FAILED, instant(invocation.getFinishedAt()),
                invocation.getSessionId(), invocation.getRunId(), invocation.getRequestId(),
                agentId(invocation.getExt()),
                new LlmFailedPayload(invocation.getLlmInvocationId(), invocation.getStepNo(),
                        invocation.getModel(), invocation.getScene(), invocation.getStatus(),
                        invocation.getErrorCode(), invocation.getErrorMessage(), invocation.getLatencyMs()));
    }

    public RuntimeEventDraft toolResult(ToolInvocationLedgerEntity invocation, ToolExecutionResult result) {
        String observation = firstNonBlank(result == null ? null : result.getLlmObservation(),
                result == null ? null : result.getPreferredObservationText(), invocation.getResponseSummary());
        String status = presentationStatus(invocation.getStatus(), result == null ? null : result.getStatus());
        RuntimeEventToolPresentation.ToolResultView toolResult =
                RuntimeEventToolPresentation.toolResultFromLedger(invocation.getResponsePayloadJson());
        // T-28：ledger payload 存在但没有 result 时也必须从 canonical 兜底；
        // 旧 replay（result==null）保持 null 行为。
        if (toolResult.text() == null && result != null) {
            toolResult = RuntimeEventToolPresentation.toolResult(
                    RuntimeEventToolPresentation.canonicalResult(result));
        }
        return new RuntimeEventDraft(RuntimeEventType.TOOL_RESULT, instant(invocation.getFinishedAt()),
                invocation.getSessionId(), invocation.getRunId(), invocation.getRequestId(), agentId(invocation.getExt()),
                new ToolResultPayload(invocation.getToolInvocationId(), invocation.getToolCallId(), invocation.getLlmInvocationId(),
                        invocation.getStepNo(), invocation.getDispatchOrder(), invocation.getToolName(), status,
                        invocation.getLlmInvocationId() == null ? "ORPHAN" : "PERSISTED",
                        ToolEventSummary.arguments(invocation.getToolName(), invocation.getRequestPayloadJson(),
                                invocation.getRequestSummary()),
                        extString(invocation, "resultSummary"), toolResult.text(), toolResult.truncated(),
                        RuntimeEventToolPresentation.observation(invocation.getToolName(), status,
                                firstNonBlank(observation, "工具未返回可展示 observation")),
                        invocation.getErrorCode(), RuntimeEventToolPresentation.errorMessage(invocation.getErrorMessage()), List.of(),
                        "SUCCEEDED".equals(status) ? toolPresentation(invocation.getToolName(), result) : null));
    }

    public RuntimeEventDraft toolStarted(ToolInvocationLedgerEntity invocation) {
        if (invocation == null || StringUtils.isBlank(invocation.getToolInvocationId())
                || !"RUNNING".equalsIgnoreCase(invocation.getStatus())) {
            return null;
        }
        return new RuntimeEventDraft(RuntimeEventType.TOOL_STARTED, instant(invocation.getStartedAt()),
                invocation.getSessionId(), invocation.getRunId(), invocation.getRequestId(), agentId(invocation.getExt()),
                new ToolStartedPayload(invocation.getToolInvocationId(), invocation.getToolCallId(),
                        invocation.getLlmInvocationId(), invocation.getStepNo(), invocation.getDispatchOrder(), invocation.getToolName(), "RUNNING",
                        invocation.getLlmInvocationId() == null ? "ORPHAN" : "PERSISTED",
                        ToolEventSummary.arguments(invocation.getToolName(), invocation.getRequestPayloadJson(),
                                invocation.getRequestSummary())));
    }

    /**
     * 旧 Run 被替代/回退的 durable 事实。事件身份默认取被替代 Run；
     * 实时发布到新 Run 的 SSE 时由调用方改用新 Run 身份，payload.runId 仍指向旧 Run。
     */
    public RuntimeEventDraft runSuperseded(RunLedgerEntity run, String supersededByRunId, String mode,
                                           String reason) {
        return draft(RuntimeEventType.RUN_SUPERSEDED, run, run.getSupersededAt(),
                new RunSupersededPayload(run.getRunId(), supersededByRunId, mode, run.getSupersededAt(), reason));
    }

    /** 实时流使用新 Run 信封身份，payload 描述被隐藏的旧 Run。 */
    public RuntimeEventDraft runSuperseded(String sessionId, String runId, String requestId, String agentId,
                                           RunSupersededPayload payload) {
        return new RuntimeEventDraft(RuntimeEventType.RUN_SUPERSEDED, Instant.now(), sessionId, runId,
                requestId, agentId, payload);
    }

    public RuntimeEventDraft artifactCreated(ArtifactLedgerEntity artifact, String agentId) {
        return artifactCreated(artifact, agentId, null);
    }

    /** 实时创建事件：stepNo 取自已持久化工具调用事实，缺失保持 null。 */
    public RuntimeEventDraft artifactCreated(ArtifactLedgerEntity artifact, String agentId, Integer stepNo) {
        String reference = firstNonBlank(artifact.getSourceId(), artifact.getArtifactId());
        ArtifactDeliveryFile delivery = ArtifactDeliveryFileMapper.fromLedger(artifact,
                ArtifactAccessState.AVAILABLE, true);
        return new RuntimeEventDraft(RuntimeEventType.ARTIFACT_CREATED, instant(artifact.getCreatedAt()),
                artifact.getSessionId(), artifact.getRunId(), artifact.getRequestId(), agentId,
                new ArtifactCreatedPayload(delivery.getArtifactId(), reference, delivery.getName(),
                        delivery.getArtifactType(), delivery.getMimeType(), delivery.getSize(), delivery.getSummary(),
                        normalizeVisibility(artifact.getVisibility()), artifact.getToolInvocationId(),
                        delivery.getSourceStage(), delivery.getAccessState().name(),
                        delivery.getPreview(), delivery.isPreviewSupported(), delivery.isDownloadSupported(),
                        ArtifactViewFactory.fromLive(artifact, delivery, reference,
                                runTask(artifact.getRunId()), stepNo)));
    }

    private String extString(ToolInvocationLedgerEntity invocation, String key) {
        if (invocation == null || invocation.getExt() == null) {
            return null;
        }
        Object value = invocation.getExt().get(key);
        return value == null ? null : String.valueOf(value);
    }

    /** 产物溯源只读本 Run 的原始任务；读取失败降级为 null，不阻断事件发布。 */
    private String runTask(String runId) {
        if (runLedgerRepository == null || StringUtils.isBlank(runId)) {
            return null;
        }
        try {
            return runLedgerRepository.findByRunId(runId)
                    .map(RunLedgerEntity::getQueryText).orElse(null);
        } catch (RuntimeException failure) {
            log.warn("产物任务溯源读取失败, runId={}, errorType={}", runId, failure.getClass().getSimpleName());
            return null;
        }
    }

    public RuntimeEventDraft status(AgentContext context, String message) {
        return new RuntimeEventDraft(RuntimeEventType.RUN_STATUS, Instant.now(), context.getSessionId(),
                stringAttribute(context, "runId"), context.getRequestId(), stringAttribute(context, "agentId"),
                new RunStatusPayload("RUNNING", message));
    }

    /** HITL 等待事件读取问题快照；读不到时回退为桌面语义，绝不阻断终态发布。 */
    private RuntimeEventPayload waitingUserInputPayload(RunLedgerEntity run) {
        if (!hitlEnabled || userInputRequestRepository == null || run == null
                || !StringUtils.isNotBlank(run.getRunId())) {
            return new RunWaitingUserInputPayload();
        }
        try {
            // 与回放共用同一选择口径：优先最近 PENDING，其次最近记录，绝不把第一问答案挂到第二问。
            return RunWaitingUserInputPayload.from(userInputRequestRepository.listByRunId(run.getRunId()));
        } catch (RuntimeException failure) {
            log.warn("等待用户输入 payload 读取失败，回退桌面语义, runId={}, errorType={}",
                    run.getRunId(), failure.getClass().getSimpleName());
            return new RunWaitingUserInputPayload();
        }
    }

    private RuntimeEventDraft draft(RuntimeEventType type, RunLedgerEntity run, Instant occurredAt, RuntimeEventPayload payload) {
        return new RuntimeEventDraft(type, instant(occurredAt), run.getSessionId(), run.getRunId(), run.getRequestId(),
                run.getAgentId(), payload);
    }

    private String agentId(java.util.Map<String, Object> ext) {
        if (ext == null) return null;
        Object value = ext.get("agentId");
        return value == null ? null : String.valueOf(value);
    }

    private String stringAttribute(AgentContext context, String key) {
        Object value = context == null ? null : context.getAttribute(key);
        return value == null ? null : String.valueOf(value);
    }

    private String stringAttr(Map<String, Object> attributes, String key) {
        Object value = attributes == null ? null : attributes.get(key);
        return value == null ? null : String.valueOf(value);
    }

    private boolean isSucceeded(String invocationStatus, String resultStatus) {
        String status = firstNonBlank(invocationStatus, resultStatus);
        return "SUCCESS".equalsIgnoreCase(status) || "SUCCEEDED".equalsIgnoreCase(status)
                || "RECORDED".equalsIgnoreCase(status) || "WAITING_USER_INPUT".equalsIgnoreCase(status);
    }

    private String presentationStatus(String invocationStatus, String resultStatus) {
        String status = firstNonBlank(invocationStatus, resultStatus);
        if ("PARTIAL_SUCCESS".equalsIgnoreCase(status) || "PARTIAL-SUCCESS".equalsIgnoreCase(status)) {
            return "PARTIAL_SUCCESS";
        }
        if ("CANCELLED".equalsIgnoreCase(status)) {
            return "CANCELLED";
        }
        // 事件信封没有 SKIPPED 枚举；交付门跳过用 PARTIAL_SUCCESS 投影，
        // 具体“已跳过”事实由 resultSummary 表达，不改信封/前端契约。
        if ("SKIPPED".equalsIgnoreCase(status)) {
            return "PARTIAL_SUCCESS";
        }
        return isSucceeded(invocationStatus, resultStatus) ? "SUCCEEDED" : "FAILED";
    }

    private java.util.Map<String, Object> toolPresentation(String toolName, ToolExecutionResult result) {
        Object output = result == null ? null : result.getStructuredOutput();
        if ("canvas_publish".equals(toolName)) return CanvasPublishPresentation.fromStructured(output);
        return GenUiPresentation.fromStructured(toolName, output);
    }

    private String normalizeVisibility(String visibility) {
        return "visible".equalsIgnoreCase(visibility) ? "VISIBLE" : "RESTRICTED";
    }
    private Instant instant(Instant value) { return value == null ? Instant.now() : value; }
    private String firstNonBlank(String... values) { return StringUtils.firstNonBlank(values); }
}
