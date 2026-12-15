package com.flocier.domain.agent.runtime.agent.react;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.llm.LlmMessage;
import com.flocier.domain.agent.runtime.llm.LlmMessageRole;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.util.List;

/**
 * 取 ReAct 自己产生的最后一条终答，不再调用第二个模型生成 summary。
 *
 * <p>只有“ASSISTANT、正文非空、无 tool_calls”的消息才算终答；失败/步数耗尽时返回 null，
 * 由调用方保留部分结果，绝不伪造成功终答。</p>
 */
@Component
public class ReactFinalAnswerResolver {

    /** ReAct 终答的产物选择结果；供 RunCompletedPayload 与回放主交付复用。 */
    public static final String FINAL_ARTIFACT_SELECTION_KEY = "react.artifactSelection";

    /**
     * 优先读取冻结的主 ReAct 消息；尚未冻结时读取实时消息，兼容直接调用 ReActAgent 的路径。
     */
    public String resolve(AgentContext context) {
        if (context == null) {
            return null;
        }
        List<LlmMessage> messages = context.getReactMemorySnapshot() == null
                || context.getReactMemorySnapshot().isEmpty()
                ? context.getMemory()
                : context.getReactMemorySnapshot();
        return resolve(messages);
    }

    public String resolve(List<LlmMessage> messages) {
        if (messages == null || messages.isEmpty()) {
            return null;
        }
        for (int index = messages.size() - 1; index >= 0; index--) {
            LlmMessage message = messages.get(index);
            if (message == null || message.getRole() != LlmMessageRole.ASSISTANT) {
                continue;
            }
            if (!StringUtils.hasText(message.getContent())) {
                continue;
            }
            if (message.getToolCalls() != null && !message.getToolCalls().isEmpty()) {
                continue;
            }
            String sanitized = RawToolCallMarkerSanitizer.sanitize(message.getContent());
            // 只有原始协议标记的消息不是可读终答，返回 null 交由调用方走受控回退。
            return StringUtils.hasText(sanitized) ? sanitized : null;
        }
        return null;
    }
}
