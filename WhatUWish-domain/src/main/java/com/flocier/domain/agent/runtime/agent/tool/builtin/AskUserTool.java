package com.flocier.domain.agent.runtime.agent.tool.builtin;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.BaseTool;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.ToolResultPayload;
import com.flocier.domain.agent.runtime.userinput.UserInputOptions;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRecord;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRepository;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestStatuses;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * 向用户提问并暂停本次 Run。
 *
 * <p>工具负责校验与写 PENDING；暂停信号由 ReAct 主循环抛出，执行策略再把 Run 记为
 * WAITING_USER_INPUT。调用后不得返回“成功/失败”空 observation。</p>
 */
public class AskUserTool implements BaseTool {
    public static final String NAME = "ask_user";
    public static final String RECORD_ATTRIBUTE = "userInput.request";
    private static final String KIND_QUESTION = "QUESTION";
    private static final int MAX_QUESTION = 2000;
    private static final int MAX_OPTIONS = 6;
    private static final int MAX_LABEL = 80;
    private static final int MAX_DESCRIPTION = 200;
    private static final int MIN_EXPIRES_SECONDS = 60;
    private static final int MAX_EXPIRES_SECONDS = 86_400;

    private final UserInputRequestRepository repository;

    public AskUserTool(UserInputRequestRepository repository) {
        this.repository = repository;
    }

    @Override public String name() { return NAME; }

    @Override public String description() {
        return "向用户提出一个必须由人回答的问题，然后暂停本次运行，等用户回答后从原步骤继续。"
                + "只在缺少只有用户才能提供的信息或选择、或执行计划需要确认时使用；"
                + "能自己查证或推断的不要问。可以是选项题、自由文本题或两者兼有。必须是本轮唯一 tool call。"
                + "仅主 Agent 可用。";
    }

    @Override public Object params() {
        Map<String, Object> question = new LinkedHashMap<>();
        question.put("type", "string");
        question.put("description", "向用户展示的问题，最多 2000 字符");
        Map<String, Object> option = new LinkedHashMap<>();
        option.put("type", "object");
        option.put("properties", Map.of(
                "id", Map.of("type", "string", "description", "选项标识；缺省由服务端生成"),
                "label", Map.of("type", "string", "description", "选项文案，最多 80 字符"),
                "description", Map.of("type", "string", "description", "选项补充说明，最多 200 字符")));
        option.put("required", List.of("label"));
        Map<String, Object> options = new LinkedHashMap<>();
        options.put("type", "array");
        options.put("description", "可选选项，最多 6 个；为空表示纯自由文本");
        options.put("items", option);
        Map<String, Object> allowFreeText = new LinkedHashMap<>();
        allowFreeText.put("type", "boolean");
        allowFreeText.put("description", "是否允许用户输入自由文本，默认 true");
        Map<String, Object> expiresInSeconds = new LinkedHashMap<>();
        expiresInSeconds.put("type", "integer");
        expiresInSeconds.put("description", "问题有效期（秒），60–86400；缺省表示不过期");
        return Map.of("type", "object", "properties", Map.of(
                "question", question,
                "options", options,
                "allowFreeText", allowFreeText,
                "expiresInSeconds", expiresInSeconds), "required", List.of("question"));
    }

    @Override public Object execute(Object input, AgentContext context) {
        if (!(input instanceof ToolInvokeRequest request) || context == null) {
            return ToolResultPayload.failure("user_input_missing_context", "缺少工具调用上下文", "无法向用户提问");
        }
        Map<String, Object> arguments = request.getArguments() == null ? Map.of() : request.getArguments();
        String question = sanitize(text(arguments.get("question")));
        if (question == null || question.isBlank()) {
            return invalid("question_missing", "问题不能为空", "请提供要展示给用户的问题");
        }
        if (question.length() > MAX_QUESTION) {
            return invalid("question_too_long", "问题超过 2000 字符", "请缩短问题后重试");
        }
        List<Map<String, Object>> options;
        try {
            options = parseOptions(arguments.get("options"));
        } catch (IllegalArgumentException badOptions) {
            return invalid("options_invalid", badOptions.getMessage(), "请修正选项后重试");
        }
        boolean allowFreeText = boolValue(arguments.get("allowFreeText"), true);
        if (options.isEmpty() && !allowFreeText) {
            return invalid("answer_mode_missing", "没有选项时必须允许自由文本",
                    "请补充选项，或允许用户自由输入");
        }
        Instant expiresAt;
        try {
            expiresAt = expiresAt(arguments.get("expiresInSeconds"));
        } catch (IllegalArgumentException badExpiry) {
            return invalid("expires_invalid", badExpiry.getMessage(), "请把有效期设置在 60–86400 秒之间");
        }

        UserInputRequestRecord record = new UserInputRequestRecord();
        record.setRequestId("ui_" + UUID.randomUUID().toString().replace("-", ""));
        record.setRunId(attribute(context, "runId"));
        record.setSessionId(context == null ? null : context.getSessionId());
        record.setUserId(context == null ? null : context.getUserId());
        record.setToolCallId(request.getToolCallId());
        record.setKind(KIND_QUESTION);
        record.setQuestion(question);
        record.setOptionsJson(UserInputOptions.toJson(options));
        record.setAllowFreeText(allowFreeText);
        record.setStatus(UserInputRequestStatuses.PENDING);
        record.setExpiresAt(expiresAt);
        record.setCreatedAt(Instant.now());
        try {
            repository.insert(record);
        } catch (RuntimeException failure) {
            return invalid("user_input_unavailable", "提问通道暂不可用", "当前无法向用户提问，请先完成任务或稍后重试");
        }
        context.setAttribute(RECORD_ATTRIBUTE, record);

        Map<String, Object> output = new LinkedHashMap<>();
        output.put("requestId", record.getRequestId());
        output.put("kind", record.getKind());
        output.put("expiresAt", record.getExpiresAt() == null ? null : record.getExpiresAt().toString());
        return ToolResultPayload.builder().success(true).status("waiting_user_input")
                .toolResult("已向用户提问，等待回答")
                .llmObservation("已向用户提问，等待用户回答；回答后将继续原任务。")
                .structuredOutput(output).build();
    }

    private List<Map<String, Object>> parseOptions(Object raw) {
        if (raw == null) return List.of();
        if (!(raw instanceof List<?> items)) {
            throw new IllegalArgumentException("options 必须是数组");
        }
        if (items.size() > MAX_OPTIONS) {
            throw new IllegalArgumentException("选项不能超过 6 个");
        }
        List<Map<String, Object>> options = new ArrayList<>();
        Set<String> ids = new LinkedHashSet<>();
        int index = 0;
        for (Object item : items) {
            index++;
            if (!(item instanceof Map<?, ?> map)) {
                throw new IllegalArgumentException("选项格式不正确");
            }
            String label = sanitize(text(map.get("label")));
            if (label == null || label.isBlank()) {
                throw new IllegalArgumentException("选项文案不能为空");
            }
            if (label.length() > MAX_LABEL) {
                throw new IllegalArgumentException("选项文案不能超过 80 字符");
            }
            String description = sanitize(text(map.get("description")));
            if (description != null && description.length() > MAX_DESCRIPTION) {
                throw new IllegalArgumentException("选项说明不能超过 200 字符");
            }
            String id = sanitize(text(map.get("id")));
            if (id == null || id.isBlank() || !ids.add(id)) {
                id = "opt_" + index;
                while (!ids.add(id)) id = id + "_" + index;
            }
            Map<String, Object> option = new LinkedHashMap<>();
            option.put("id", id);
            option.put("label", label);
            if (description != null && !description.isBlank()) option.put("description", description);
            options.add(option);
        }
        return options;
    }

    private Instant expiresAt(Object raw) {
        if (raw == null) return null;
        String value = String.valueOf(raw).trim();
        if (value.isEmpty()) return null;
        int seconds;
        try {
            seconds = Integer.parseInt(value);
        } catch (NumberFormatException invalid) {
            throw new IllegalArgumentException("expiresInSeconds 必须是整数");
        }
        if (seconds < MIN_EXPIRES_SECONDS || seconds > MAX_EXPIRES_SECONDS) {
            throw new IllegalArgumentException("expiresInSeconds 必须在 60–86400 之间");
        }
        return Instant.now().plus(seconds, ChronoUnit.SECONDS);
    }

    private boolean boolValue(Object raw, boolean defaultValue) {
        if (raw == null) return defaultValue;
        if (raw instanceof Boolean value) return value;
        return Boolean.parseBoolean(String.valueOf(raw));
    }

    private String attribute(AgentContext context, String key) {
        Object value = context == null ? null : context.getAttribute(key);
        return value == null ? null : String.valueOf(value);
    }

    private String text(Object raw) {
        return raw == null ? null : String.valueOf(raw);
    }

    /** 用户可见文本：去控制字符，保留换行与制表。 */
    private String sanitize(String raw) {
        if (raw == null) return null;
        StringBuilder cleaned = new StringBuilder(raw.length());
        for (int i = 0; i < raw.length(); i++) {
            char value = raw.charAt(i);
            if (value == '\n' || value == '\t') cleaned.append(value);
            else if (value >= 0x20 && value != 0x7f) cleaned.append(value);
        }
        return cleaned.toString().trim();
    }

    private ToolResultPayload invalid(String code, String message, String observation) {
        return ToolResultPayload.failure(code, message, observation);
    }
}
