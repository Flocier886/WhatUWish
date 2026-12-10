package com.flocier.domain.agent.runtime.agent.tool.builtin;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.BaseTool;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.ToolResultPayload;
import com.flocier.domain.agent.runtime.userinput.UserInputOptions;
import com.flocier.domain.agent.runtime.userinput.UserInputQuestions;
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
 * <p>支持旧的单题 payload（question/options/allowFreeText）与新的 1–4 题 payload
 * （questions 数组，每题可多选、可分题 allowOther）。工具负责校验并写 PENDING；
 * 暂停信号由 ReAct 主循环抛出，执行策略再把 Run 记为 WAITING_USER_INPUT。</p>
 */
public class AskUserTool implements BaseTool {
    public static final String NAME = "ask_user";
    public static final String RECORD_ATTRIBUTE = "userInput.request";
    private static final String KIND_QUESTION = "QUESTION";
    private static final int MAX_QUESTION = UserInputQuestions.MAX_QUESTION;
    private static final int MAX_HEADER = UserInputQuestions.MAX_HEADER;
    private static final int MAX_OPTIONS = UserInputQuestions.MAX_OPTIONS;
    private static final int MAX_LABEL = UserInputQuestions.MAX_LABEL;
    private static final int MAX_DESCRIPTION = UserInputQuestions.MAX_DESCRIPTION;
    private static final int MIN_EXPIRES_SECONDS = 60;
    private static final int MAX_EXPIRES_SECONDS = 86_400;

    private final UserInputRequestRepository repository;

    public AskUserTool(UserInputRequestRepository repository) {
        this.repository = repository;
    }

    @Override public String name() { return NAME; }

    @Override public String description() {
        return "向用户提出必须由人回答的问题（一次 1–4 题），然后暂停本次运行，等用户回答后从原步骤继续。"
                + "每题可提供选项、多选和“其他”自由文本；只在缺少只有用户才能提供的信息或选择、"
                + "或执行计划需要确认时使用；能自己查证或推断的不要问。必须是本轮唯一 tool call。"
                + "仅主 Agent 可用。";
    }

    @Override public Object params() {
        Map<String, Object> id = new LinkedHashMap<>();
        id.put("type", "string");
        id.put("description", "问题标识；缺省由服务端生成，回答时用于匹配");
        Map<String, Object> header = new LinkedHashMap<>();
        header.put("type", "string");
        header.put("description", "问题短标签，最多 20 字符");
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
        Map<String, Object> multiSelect = new LinkedHashMap<>();
        multiSelect.put("type", "boolean");
        multiSelect.put("description", "是否允许多选，默认 false");
        Map<String, Object> allowOther = new LinkedHashMap<>();
        allowOther.put("type", "boolean");
        allowOther.put("description", "是否允许自由文本/其他，默认 true");

        Map<String, Object> questionItem = new LinkedHashMap<>();
        questionItem.put("type", "object");
        questionItem.put("properties", Map.of(
                "id", id,
                "header", header,
                "question", question,
                "options", options,
                "multiSelect", multiSelect,
                "allowOther", allowOther));
        questionItem.put("required", List.of("question"));
        Map<String, Object> questions = new LinkedHashMap<>();
        questions.put("type", "array");
        questions.put("description", "一次 1–4 个问题；使用本字段时不再需要顶层 question/options");
        questions.put("minItems", 1);
        questions.put("maxItems", UserInputQuestions.MAX_QUESTIONS);
        questions.put("items", questionItem);

        Map<String, Object> legacyAllowFreeText = new LinkedHashMap<>();
        legacyAllowFreeText.put("type", "boolean");
        legacyAllowFreeText.put("description", "旧单题 payload：是否允许用户输入自由文本，默认 true");
        Map<String, Object> expiresInSeconds = new LinkedHashMap<>();
        expiresInSeconds.put("type", "integer");
        expiresInSeconds.put("description", "整组问题有效期（秒），60–86400；缺省表示不过期");

        Map<String, Object> properties = new LinkedHashMap<>();
        properties.put("questions", questions);
        properties.put("question", question);
        properties.put("options", options);
        properties.put("allowFreeText", legacyAllowFreeText);
        properties.put("expiresInSeconds", expiresInSeconds);
        return Map.of("type", "object", "properties", properties);
    }

    @Override public Object execute(Object input, AgentContext context) {
        if (!(input instanceof ToolInvokeRequest request) || context == null) {
            return ToolResultPayload.failure("user_input_missing_context", "缺少工具调用上下文", "无法向用户提问");
        }
        Map<String, Object> arguments = request.getArguments() == null ? Map.of() : request.getArguments();

        List<Map<String, Object>> questions;
        if (arguments.containsKey("questions")) {
            try {
                questions = parseQuestions(arguments.get("questions"),
                        boolValue(arguments.get("allowFreeText"), true));
            } catch (IllegalArgumentException invalidQuestions) {
                return invalid("questions_invalid", invalidQuestions.getMessage(), "请修正问题后重试");
            }
        } else {
            // 旧单题 payload 保持原校验顺序与错误码。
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
            questions = List.of(UserInputQuestions.legacy(question, options, allowFreeText));
        }

        Instant expiresAt;
        try {
            expiresAt = expiresAt(arguments.get("expiresInSeconds"));
        } catch (IllegalArgumentException badExpiry) {
            return invalid("expires_invalid", badExpiry.getMessage(), "请把有效期设置在 60–86400 秒之间");
        }

        Map<String, Object> first = questions.get(0);
        UserInputRequestRecord record = new UserInputRequestRecord();
        record.setRequestId("ui_" + UUID.randomUUID().toString().replace("-", ""));
        record.setRunId(attribute(context, "runId"));
        record.setSessionId(context.getSessionId());
        record.setUserId(context.getUserId());
        record.setToolCallId(request.getToolCallId());
        record.setKind(KIND_QUESTION);
        // 旧列写第一题摘要，保证旧 replay/旧客户端可读；多题以 questions_json 为准。
        record.setQuestion(UserInputQuestions.questionText(first));
        record.setOptionsJson(UserInputOptions.toJson(UserInputQuestions.options(first)));
        record.setAllowFreeText(UserInputQuestions.allowOther(first));
        record.setQuestionsJson(UserInputQuestions.toJson(questions));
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
        output.put("questions", questions);
        return ToolResultPayload.builder().success(true).status("waiting_user_input")
                .toolResult("已向用户提问，等待回答")
                .llmObservation("已向用户提问，等待用户回答；回答后将继续原任务。")
                .structuredOutput(output).build();
    }

    /** 新 payload：1–4 题；每题至少一种可答方式，id 缺失时按题序生成。 */
    private List<Map<String, Object>> parseQuestions(Object raw, boolean defaultAllowOther) {
        if (!(raw instanceof List<?> items)) {
            throw new IllegalArgumentException("questions 必须是数组");
        }
        if (items.isEmpty() || items.size() > UserInputQuestions.MAX_QUESTIONS) {
            throw new IllegalArgumentException("一次只能提 1–4 个问题");
        }
        List<Map<String, Object>> questions = new ArrayList<>();
        Set<String> ids = new LinkedHashSet<>();
        int index = 0;
        for (Object item : items) {
            index++;
            if (!(item instanceof Map<?, ?> map)) {
                throw new IllegalArgumentException("第 " + index + " 个问题格式不正确");
            }
            Map<String, Object> question = new LinkedHashMap<>();
            String explicitId = sanitize(text(map.get("id")));
            String id;
            if (explicitId == null || explicitId.isBlank()) {
                id = "q" + index;
                while (!ids.add(id)) {
                    id = id + "_" + index;
                }
            } else {
                id = explicitId;
                if (!ids.add(id)) {
                    throw new IllegalArgumentException("问题 id 不能重复");
                }
            }
            question.put("id", id);

            String header = sanitize(text(map.get("header")));
            if (header != null && header.length() > MAX_HEADER) {
                throw new IllegalArgumentException("问题标题不能超过 20 字符");
            }
            if (header != null && !header.isBlank()) {
                question.put("header", header);
            }

            String text = sanitize(text(map.get("question")));
            if (text == null || text.isBlank()) {
                throw new IllegalArgumentException("第 " + index + " 个问题不能为空");
            }
            if (text.length() > MAX_QUESTION) {
                throw new IllegalArgumentException("问题超过 2000 字符");
            }
            question.put("question", text);

            List<Map<String, Object>> options = parseOptions(map.get("options"));
            boolean multiSelect = boolValue(map.get("multiSelect"), false);
            boolean allowOther = map.get("allowOther") == null
                    ? defaultAllowOther
                    : boolValue(map.get("allowOther"), defaultAllowOther);
            if (options.isEmpty() && !allowOther) {
                throw new IllegalArgumentException("第 " + index + " 个问题没有可答方式");
            }
            question.put("options", options);
            question.put("multiSelect", multiSelect);
            question.put("allowOther", allowOther);
            questions.add(question);
        }
        return questions;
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
        return UserInputQuestions.sanitize(raw);
    }

    private ToolResultPayload invalid(String code, String message, String observation) {
        return ToolResultPayload.failure(code, message, observation);
    }
}
