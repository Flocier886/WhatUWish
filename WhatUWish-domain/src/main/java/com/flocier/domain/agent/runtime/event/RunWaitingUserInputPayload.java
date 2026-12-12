package com.flocier.domain.agent.runtime.event;

import com.flocier.domain.agent.runtime.userinput.UserInputAnswers;
import com.flocier.domain.agent.runtime.userinput.UserInputOptions;
import com.flocier.domain.agent.runtime.userinput.UserInputQuestions;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRecord;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestStatuses;
import lombok.Getter;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 等待用户输入事件的 payload。
 *
 * <p>新增字段全部可选：没有 {@code requestId} 的等待仍是桌面接管，旧 replay 反序列化不受影响。
 * HITL 提问只在 {@code requestId} 存在时才可回答。</p>
 *
 * <p>实时与回放共用同一个 {@link #from(UserInputRequestRecord)} 工厂，避免两套投影漂移。
 * {@code status} 仍保留为 wire 事件状态 {@code WAITING_USER_INPUT}；问题生命周期
 * （PENDING/ANSWERED/EXPIRED/CANCELLED）放在新增的 {@code requestStatus}，避免破坏 v1 契约。</p>
 */
@Getter
public final class RunWaitingUserInputPayload implements RuntimeEventPayload {
    /** 展示用回答文本上限，避免多题长文本把等待事件体积放大。 */
    private static final int MAX_ANSWER_TEXT = 1_200;
    private final String status = "WAITING_USER_INPUT";
    private final String message;
    private final String requestId;
    private final String kind;
    private final String question;
    private final List<Map<String, Object>> options;
    private final Boolean allowFreeText;
    private final String expiresAt;
    /** 规范问题数组 [{id,header,question,options,multiSelect,allowOther}]；旧记录由 legacy 列合成。 */
    private final List<Map<String, Object>> questions;
    /** 已答内容 [{questionId,optionIds,text}]；未回答时为空列表。 */
    private final List<Map<String, Object>> answers;
    /** 持久化的问题状态：PENDING/ANSWERED/EXPIRED/CANCELLED。 */
    private final String requestStatus;
    private final String answeredAt;
    private final String resumeRequestId;
    private final String resumeRunId;

    /** 桌面接管：保持旧 payload 语义。 */
    public RunWaitingUserInputPayload() {
        this.message = "等待用户完成桌面操作";
        this.requestId = null;
        this.kind = null;
        this.question = null;
        this.options = null;
        this.allowFreeText = null;
        this.expiresAt = null;
        this.questions = null;
        this.answers = null;
        this.requestStatus = null;
        this.answeredAt = null;
        this.resumeRequestId = null;
        this.resumeRunId = null;
    }

    private RunWaitingUserInputPayload(UserInputRequestRecord record) {
        this.message = "等待用户回答";
        this.requestId = record.getRequestId();
        this.kind = record.getKind();
        this.question = record.getQuestion();
        this.options = UserInputOptions.parse(record.getOptionsJson());
        this.allowFreeText = record.getAllowFreeText();
        this.expiresAt = iso(record.getExpiresAt());
        this.questions = questions(record);
        this.answers = answers(record, this.questions);
        this.requestStatus = record.getStatus();
        this.answeredAt = iso(record.getAnsweredAt());
        this.resumeRequestId = record.getResumeRequestId();
        this.resumeRunId = record.getResumeRunId();
    }

    public static RunWaitingUserInputPayload from(UserInputRequestRecord record) {
        return record == null ? new RunWaitingUserInputPayload() : new RunWaitingUserInputPayload(record);
    }

    /**
     * 一个 Run 多次提问时选择“当前应展示”的记录。
     *
     * <p>优先最近一条 PENDING（仍在等待），否则取最近一条记录；只按 createdAt/requestId
     * 排序，不把第一问的答案挂到第二问。工具卡另有 toolCallId/requestId 精确匹配。</p>
     */
    public static RunWaitingUserInputPayload from(List<UserInputRequestRecord> records) {
        return from(select(records));
    }

    /** 与 {@link #from(List)} 共用选择口径；回放停止快照也用它。 */
    public static UserInputRequestRecord select(List<UserInputRequestRecord> records) {
        if (records == null || records.isEmpty()) {
            return null;
        }
        UserInputRequestRecord latest = null;
        UserInputRequestRecord latestPending = null;
        for (UserInputRequestRecord record : records) {
            if (record == null) {
                continue;
            }
            if (latest == null || newer(record, latest)) {
                latest = record;
            }
            if (UserInputRequestStatuses.PENDING.equalsIgnoreCase(record.getStatus())
                    && (latestPending == null || newer(record, latestPending))) {
                latestPending = record;
            }
        }
        return latestPending != null ? latestPending : latest;
    }

    private static List<Map<String, Object>> questions(UserInputRequestRecord record) {
        String json = record.getQuestionsJson();
        if (json != null && !json.isBlank()) {
            // 字段存在但 JSON 损坏：按契约降级为空，不能回填 legacy 列冒充完整快照。
            List<Map<String, Object>> parsed = UserInputQuestions.parse(json);
            return parsed == null || parsed.isEmpty() ? List.of() : List.copyOf(parsed);
        }
        // 旧记录没有 questions_json 时才由 legacy 单题列合成。
        List<Map<String, Object>> resolved = UserInputQuestions.resolve(record);
        return resolved == null || resolved.isEmpty() ? List.of() : List.copyOf(resolved);
    }

    /**
     * answers_json 优先；旧记录没有 answers_json 时从 answer_option_id/answer_text
     * 合成第一题回答，保证旧单题记录刷新后仍能看到已答内容。坏 JSON 降级为空列表。
     */
    private static List<Map<String, Object>> answers(UserInputRequestRecord record,
                                                     List<Map<String, Object>> questions) {
        String json = record.getAnswersJson();
        if (json != null && !json.isBlank()) {
            return sanitizeAnswers(UserInputAnswers.parse(json));
        }
        String optionId = record.getAnswerOptionId();
        String text = sanitizeAnswerText(record.getAnswerText());
        if ((optionId == null || optionId.isBlank()) && (text == null || text.isBlank())) {
            return List.of();
        }
        Map<String, Object> answer = new LinkedHashMap<>();
        answer.put("questionId", questions.isEmpty() ? "q1" : UserInputQuestions.id(questions.get(0)));
        if (optionId != null && !optionId.isBlank()) {
            answer.put("optionIds", List.of(optionId));
        }
        if (text != null && !text.isBlank()) {
            answer.put("text", text);
        }
        return List.of(answer);
    }

    private static List<Map<String, Object>> sanitizeAnswers(List<Map<String, Object>> answers) {
        List<Map<String, Object>> sanitized = new ArrayList<>(answers.size());
        for (Map<String, Object> answer : answers) {
            if (answer == null) {
                continue;
            }
            Map<String, Object> item = new LinkedHashMap<>();
            Object questionId = answer.get("questionId");
            if (questionId != null) {
                item.put("questionId", String.valueOf(questionId));
            }
            Object optionIds = answer.get("optionIds");
            if (optionIds instanceof List<?> ids) {
                List<String> values = new ArrayList<>(ids.size());
                for (Object id : ids) {
                    if (id != null) {
                        values.add(String.valueOf(id));
                    }
                }
                if (!values.isEmpty()) {
                    item.put("optionIds", List.copyOf(values));
                }
            }
            String text = sanitizeAnswerText(answer.get("text") == null ? null : String.valueOf(answer.get("text")));
            if (text != null && !text.isBlank()) {
                item.put("text", text);
            }
            if (!item.isEmpty()) {
                sanitized.add(item);
            }
        }
        return List.copyOf(sanitized);
    }

    /** 展示用回答文本去控制字符并限制在运行展示的 observation 量级。 */
    private static String sanitizeAnswerText(String raw) {
        String cleaned = UserInputQuestions.sanitize(raw);
        if (cleaned == null) {
            return null;
        }
        return cleaned.length() > MAX_ANSWER_TEXT
                ? cleaned.substring(0, MAX_ANSWER_TEXT) : cleaned;
    }

    private static boolean newer(UserInputRequestRecord candidate, UserInputRequestRecord current) {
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

    private static String iso(Instant value) {
        return value == null ? null : value.toString();
    }
}
