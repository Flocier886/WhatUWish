package com.flocier.domain.agent.ledger.service.replay;

import com.flocier.domain.agent.ledger.model.entity.ToolInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.model.execution.ExecutionToolInvocation;
import com.flocier.domain.agent.ledger.model.replay.ToolReplayEntry;
import com.flocier.domain.agent.runtime.event.RunWaitingUserInputPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEventToolPresentation;
import com.flocier.domain.agent.runtime.event.ToolEventSummary;
import com.flocier.domain.agent.runtime.userinput.UserInputQuestions;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRecord;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRepository;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestStatuses;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * ask_user 工具卡的结构化回放投影。
 *
 * <p>按 runId + toolCallId 精确匹配持久化提问记录；记录缺少 toolCallId 时再用
 * ledger result 里的 requestId 兜底。匹配不到就回退默认投影，绝不把第一问的答案挂到第二问。</p>
 */
@Component
public class AskUserReplayProjector implements ToolReplayProjector {

    public static final String TOOL_NAME = "ask_user";

    private final DefaultToolReplayProjector fallback;

    @Autowired(required = false)
    private UserInputRequestRepository repository;

    public AskUserReplayProjector(DefaultToolReplayProjector fallback) {
        this.fallback = fallback;
    }

    @Override
    public boolean supports(String toolName) {
        return TOOL_NAME.equals(toolName);
    }

    @Override
    public ToolReplayEntry project(ExecutionToolInvocation view, int sequence) {
        ToolInvocationLedgerEntity tool = view.getToolInvocation();
        UserInputRequestRecord record = findRecord(tool);
        if (record == null) {
            return fallback.project(view, sequence);
        }
        RunWaitingUserInputPayload payload = RunWaitingUserInputPayload.from(record);
        Map<String, Object> data = data(payload);
        RuntimeEventToolPresentation.ToolResultView text = ReplayEntrySupport.controlledResult(data);
        if (text.text() == null) {
            return fallback.project(view, sequence);
        }
        return ReplayEntrySupport.entry(view, sequence, summary(payload),
                text.text(), text.truncated(), null);
    }

    private Map<String, Object> data(RunWaitingUserInputPayload payload) {
        Map<String, Object> data = new LinkedHashMap<>();
        put(data, "requestId", payload.getRequestId());
        put(data, "kind", payload.getKind());
        put(data, "expiresAt", payload.getExpiresAt());
        data.put("questions", payload.getQuestions() == null ? List.of() : payload.getQuestions());
        data.put("answers", payload.getAnswers() == null ? List.of() : payload.getAnswers());
        put(data, "requestStatus", payload.getRequestStatus());
        put(data, "answeredAt", payload.getAnsweredAt());
        put(data, "resumeRequestId", payload.getResumeRequestId());
        put(data, "resumeRunId", payload.getResumeRunId());
        return data;
    }

    private String summary(RunWaitingUserInputPayload payload) {
        String subject = "向用户提问";
        if (payload.getQuestions() != null && !payload.getQuestions().isEmpty()) {
            Map<String, Object> first = payload.getQuestions().get(0);
            String header = UserInputQuestions.header(first);
            String question = UserInputQuestions.questionText(first);
            String label = StringUtils.hasText(header) ? header : question;
            if (StringUtils.hasText(label)) {
                subject = "提问：" + ReplayEntrySupport.clipped(label, 40);
            }
        }
        return ToolEventSummary.clean(subject + " · " + stateLabel(payload.getRequestStatus()));
    }

    private String stateLabel(String requestStatus) {
        if (UserInputRequestStatuses.ANSWERED.equalsIgnoreCase(requestStatus)) return "已回答";
        if (UserInputRequestStatuses.EXPIRED.equalsIgnoreCase(requestStatus)) return "已过期";
        if (UserInputRequestStatuses.CANCELLED.equalsIgnoreCase(requestStatus)) return "已停止";
        return "等待回答";
    }

    /** 只按工具调用的身份匹配；无法定位时不回退到同 Run 的其它提问。 */
    private UserInputRequestRecord findRecord(ToolInvocationLedgerEntity tool) {
        if (repository == null || tool == null || !StringUtils.hasText(tool.getRunId())) {
            return null;
        }
        List<UserInputRequestRecord> records;
        try {
            records = repository.listByRunId(tool.getRunId());
        } catch (RuntimeException failure) {
            return null;
        }
        if (records == null || records.isEmpty()) {
            return null;
        }
        UserInputRequestRecord match = null;
        String toolCallId = tool.getToolCallId();
        String requestId = requestId(tool);
        for (UserInputRequestRecord record : records) {
            if (record == null) {
                continue;
            }
            boolean toolMatch = StringUtils.hasText(toolCallId) && toolCallId.equals(record.getToolCallId());
            boolean requestMatch = StringUtils.hasText(requestId) && requestId.equals(record.getRequestId());
            if ((toolMatch || requestMatch) && (match == null || newer(record, match))) {
                match = record;
            }
        }
        return match;
    }

    private String requestId(ToolInvocationLedgerEntity tool) {
        Map<String, Object> result = ReplayEntrySupport.resultObject(tool);
        return result == null ? null : ReplayEntrySupport.text(result.get("requestId"));
    }

    private boolean newer(UserInputRequestRecord candidate, UserInputRequestRecord current) {
        Instant left = candidate.getCreatedAt();
        Instant right = current.getCreatedAt();
        if (left != null && right != null && !left.equals(right)) {
            return left.isAfter(right);
        }
        if (left != null && right == null) {
            return true;
        }
        if (left == null && right != null) {
            return false;
        }
        String leftId = candidate.getRequestId() == null ? "" : candidate.getRequestId();
        String rightId = current.getRequestId() == null ? "" : current.getRequestId();
        return leftId.compareTo(rightId) > 0;
    }

    private static void put(Map<String, Object> target, String key, Object value) {
        if (value != null) {
            target.put(key, value);
        }
    }
}
