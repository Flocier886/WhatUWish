package com.flocier.domain.agent.runtime.agent;

import com.flocier.domain.agent.runtime.agent.tool.ToolCollection;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeRegistry;
import com.flocier.domain.agent.runtime.llm.LlmMessage;
import com.flocier.domain.agent.runtime.llm.ToolCall;
import com.flocier.domain.agent.runtime.printer.Printer;
import com.flocier.domain.agent.runtime.stream.AgentResultWriter;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class AgentContext {
    /** 单次运行模式由服务端设置；普通调用保持原有主链行为。 */
    @Builder.Default
    private AgentRunMode runMode = AgentRunMode.MAIN;
    /** 仅后台复盘持有的读取版本、文件变更与取消状态。 */
    private com.flocier.domain.agent.runtime.skill.review.SkillReviewState skillReviewState;
    /** 当前 ReAct 决策已落账的父 LLM invocation 标识。 */
    public static final String CURRENT_LLM_INVOCATION_ID_ATTRIBUTE = "currentLlmInvocationId";
    /**
     * workspace_read 去重状态属性前缀。
     *
     * <p>压缩替换上下文后只失效“正文去重”，hash 校验状态仍需保留。</p>
     */
    public static final String WORKSPACE_READ_STATE_PREFIX = "conversation.workspace.read:";
    /** 正文代际：压缩替换上下文后递增，使旧读取范围的正文去重失效。 */
    public static final String WORKSPACE_READ_CONTENT_EPOCH_ATTRIBUTE = "conversation.workspace.read.epoch";

    private String requestId;
    /** 发起本次运行的认证用户；由服务端写入，不接受客户端指定。 */
    private String userId;
    private String sessionId;
    private String traceId;
    private String query;
    /**
     * 当前执行任务原文。
     * 这里只保留任务本身，不再混入记忆注入文本。
     */
    private String task;
    /**
     * 记忆注入文本。
     * 用于在主链路中单独承载从账本或短期记忆中提取出的上下文提示。
     */
    private String memoryPrompt;
    /** 已持久化工作记忆或冷启动 Ledger 过渡消息。 */
    @Builder.Default
    private List<LlmMessage> workingMemoryMessages = new CopyOnWriteArrayList<>();
    /** 最近一次运行中压缩后的前缀长度，收口时只追加其后缀。 */
    private Integer workingMemoryPreloadSize;
    /** 进入 SummaryAgent 前冻结的主 ReAct 消息；后置摘要不写入工作记忆。 */
    private List<LlmMessage> reactMemorySnapshot;
    private Integer maxStep;
    private Integer currentStep;
    private Boolean completed;
    /** 协作式取消信号；旧入口不设置时为 null，等价于不可取消。 */
    private RunCancellationToken cancellationToken;
    private String finishReason;
    private String result;
    private String lastThought;
    private String lastObservation;
    private ToolCollection toolCollection;
    private Printer printer;
    private AgentResultWriter resultWriter;
    @Builder.Default
    private List<LlmMessage> memory = new CopyOnWriteArrayList<>();
    @Builder.Default
    private List<ToolCall> lastToolCalls = new CopyOnWriteArrayList<>();
    @Builder.Default
    private List<ToolExecutionResult> toolExecutionResults = new CopyOnWriteArrayList<>();
    @Builder.Default
    private Map<String, Object> attributes = new ConcurrentHashMap<>();
    @Builder.Default
    private ArtifactRuntimeRegistry artifactRuntimeRegistry = new ArtifactRuntimeRegistry();

    /** 工作区结束时用 null 删除属性；ConcurrentHashMap 不允许保存 null 值。 */
    public <T> void setAttribute(String key, T value) {
        if (value == null) attributes.remove(key);
        else attributes.put(key, value);
    }

    @SuppressWarnings("unchecked")
    public <T> T getAttribute(String key) {
        return (T) attributes.get(key);
    }

    public void appendMemory(LlmMessage message) {
        if (message != null) {
            memory.add(message);
        }
    }

    public void replaceLastToolCalls(List<ToolCall> toolCalls) {
        lastToolCalls.clear();
        if (toolCalls != null) {
            lastToolCalls.addAll(toolCalls);
        }
    }

    public void appendToolExecutionResult(ToolExecutionResult result) {
        if (result != null) {
            toolExecutionResults.add(result);
        }
    }

    public ArtifactRuntimeRegistry requireArtifactRuntimeRegistry() {
        if (artifactRuntimeRegistry == null) {
            artifactRuntimeRegistry = new ArtifactRuntimeRegistry();
        }
        return artifactRuntimeRegistry;
    }

    /**
     * 当前工具调用所属的父 LLM invocation。
     * 仅由 LLM 执行器在成功完成账本写入后设置；没有父调用的兼容入口保持为空。
     */
    public void setCurrentLlmInvocationId(String llmInvocationId) {
        if (llmInvocationId == null || llmInvocationId.isBlank()) {
            attributes.remove(CURRENT_LLM_INVOCATION_ID_ATTRIBUTE);
            return;
        }
        attributes.put(CURRENT_LLM_INVOCATION_ID_ATTRIBUTE, llmInvocationId);
    }

    public String getCurrentLlmInvocationId() {
        Object value = attributes.get(CURRENT_LLM_INVOCATION_ID_ATTRIBUTE);
        return value == null ? null : String.valueOf(value);
    }

    /**
     * 清理 workspace_read 全部状态（正文去重与 hash 校验）。
     *
     * <p>仅在确实丢弃读取记录时使用；工作记忆压缩不应调用它，否则会连带
     * 丢失安全编辑所需的 hash 校验。</p>
     */
    public void clearWorkspaceReadState() {
        if (attributes == null) return;
        attributes.keySet().removeIf(key -> key != null && key.startsWith(WORKSPACE_READ_STATE_PREFIX));
    }

    /**
     * 压缩替换上下文后失效“正文去重有效”，保留 hash 校验状态。
     *
     * <p>旧读取正文可能已不在当前上下文，同范围再读必须返回正文；但文件未变化时
     * {@code workspace_edit} 仍可基于读取时 hash 安全执行。</p>
     */
    public void invalidateWorkspaceReadStateContent() {
        if (attributes == null) return;
        attributes.merge(WORKSPACE_READ_CONTENT_EPOCH_ATTRIBUTE, 1,
                (current, ignored) -> current instanceof Number number ? number.intValue() + 1 : 1);
    }

    /** 当前正文代际；读取状态只有属于当前代际时才可以返回 unchanged。 */
    public int workspaceReadContentEpoch() {
        Object value = attributes == null ? null : attributes.get(WORKSPACE_READ_CONTENT_EPOCH_ATTRIBUTE);
        return value instanceof Number number ? number.intValue() : 0;
    }
}
