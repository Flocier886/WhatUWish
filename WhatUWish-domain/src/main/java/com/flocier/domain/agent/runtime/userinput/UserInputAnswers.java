package com.flocier.domain.agent.runtime.userinput;

import com.alibaba.fastjson.JSON;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 多题回答的校验、持久化 JSON 与续跑观察文本。
 *
 * <p>校验一次性覆盖全部题目；任何一题不合法都整体拒绝，不产生半份回答。
 * 单选必须恰好一个选项，多选至少一个；自由文本仅在题目 allowOther=true 时允许，
 * 无选项题必须提供文本。</p>
 */
public final class UserInputAnswers {

    public static final int MAX_TEXT = 10_000;

    public static final String CODE_REQUIRED = "USER_INPUT_ANSWERS_REQUIRED";
    public static final String CODE_COUNT_MISMATCH = "USER_INPUT_ANSWERS_COUNT_MISMATCH";
    public static final String CODE_SHAPE_INVALID = "USER_INPUT_ANSWER_SHAPE_INVALID";
    public static final String CODE_OPTION_INVALID = "USER_INPUT_OPTION_INVALID";
    public static final String CODE_MISSING = "USER_INPUT_ANSWER_MISSING";
    public static final String CODE_TOO_LONG = "USER_INPUT_ANSWER_TOO_LONG";
    public static final String CODE_OTHER_NOT_ALLOWED = "USER_INPUT_OTHER_NOT_ALLOWED";

    private UserInputAnswers() {
    }

    public record Validation(List<Map<String, Object>> answers, String errorCode, String errorMessage) {
        public boolean valid() {
            return errorCode == null;
        }
    }

    public static String toJson(List<Map<String, Object>> answers) {
        return answers == null || answers.isEmpty() ? null : JSON.toJSONString(answers);
    }

    public static List<Map<String, Object>> parse(String json) {
        if (json == null || json.isBlank()) {
            return List.of();
        }
        try {
            List<Map<String, Object>> parsed = new ArrayList<>();
            for (Object item : JSON.parseArray(json)) {
                if (!(item instanceof Map<?, ?> map)) {
                    continue;
                }
                Map<String, Object> answer = new LinkedHashMap<>();
                answer.put("questionId", map.get("questionId"));
                Object optionIds = map.get("optionIds");
                if (optionIds instanceof List<?> list) {
                    List<String> ids = new ArrayList<>();
                    for (Object id : list) {
                        if (id != null) {
                            ids.add(String.valueOf(id));
                        }
                    }
                    answer.put("optionIds", ids);
                }
                Object text = map.get("text");
                if (text != null) {
                    answer.put("text", String.valueOf(text));
                }
                parsed.add(answer);
            }
            return parsed;
        } catch (RuntimeException malformed) {
            return List.of();
        }
    }

    /** 全量校验；成功时返回按题目顺序排列的规范回答。 */
    public static Validation validate(List<Map<String, Object>> questions,
                                      List<UserInputAnswer> rawAnswers) {
        if (questions == null || questions.isEmpty()) {
            return error(CODE_REQUIRED, "该问题没有可回答的内容，请刷新后重试");
        }
        if (rawAnswers == null) {
            return error(CODE_REQUIRED, "请回答全部问题");
        }
        if (rawAnswers.size() != questions.size()) {
            return error(CODE_COUNT_MISMATCH, "请回答全部问题，且每个问题只回答一次");
        }
        Map<String, UserInputAnswer> answerByQuestion = new LinkedHashMap<>();
        for (UserInputAnswer raw : rawAnswers) {
            if (raw == null || raw.questionId() == null || raw.questionId().isBlank()) {
                return error(CODE_COUNT_MISMATCH, "回答与问题不匹配，请刷新后重试");
            }
            String questionId = raw.questionId().trim();
            if (answerByQuestion.put(questionId, raw) != null) {
                return error(CODE_COUNT_MISMATCH, "同一问题不能重复回答");
            }
        }

        List<Map<String, Object>> normalized = new ArrayList<>();
        for (Map<String, Object> question : questions) {
            String questionId = UserInputQuestions.id(question);
            UserInputAnswer raw = answerByQuestion.get(questionId);
            if (raw == null) {
                return error(CODE_COUNT_MISMATCH, "请回答全部问题，且每个问题只回答一次");
            }

            List<String> optionIds = new ArrayList<>();
            Set<String> seen = new LinkedHashSet<>();
            if (raw.optionIds() != null) {
                for (String rawOptionId : raw.optionIds()) {
                    String optionId = rawOptionId == null ? null : rawOptionId.trim();
                    if (optionId == null || optionId.isEmpty()) {
                        return error(CODE_SHAPE_INVALID, "选项格式不正确，请刷新后重试");
                    }
                    if (!seen.add(optionId)) {
                        return error(CODE_SHAPE_INVALID, "同一选项不能重复选择");
                    }
                    optionIds.add(optionId);
                }
            }

            List<Map<String, Object>> options = UserInputQuestions.options(question);
            for (String optionId : optionIds) {
                if (options.stream().noneMatch(option -> optionId.equals(String.valueOf(option.get("id"))))) {
                    return error(CODE_OPTION_INVALID, "回答包含不属于该问题的选项，请刷新后重试");
                }
            }

            boolean multiSelect = UserInputQuestions.multiSelect(question);
            if (!optionIds.isEmpty() && !multiSelect && optionIds.size() != 1) {
                return error(CODE_SHAPE_INVALID, "单选题只能选择一个选项");
            }

            String text = clean(raw.text());
            if (text != null && text.length() > MAX_TEXT) {
                return error(CODE_TOO_LONG, "回答内容过长，请缩短后重试");
            }
            if (optionIds.isEmpty() && text == null) {
                return error(CODE_MISSING, "请为每个问题选择选项或填写文本");
            }
            if (text != null && !UserInputQuestions.allowOther(question)) {
                return error(CODE_OTHER_NOT_ALLOWED, "该问题不支持自由文本");
            }

            Map<String, Object> answer = new LinkedHashMap<>();
            answer.put("questionId", questionId);
            if (!optionIds.isEmpty()) {
                answer.put("optionIds", optionIds);
            }
            if (text != null) {
                answer.put("text", text);
            }
            normalized.add(answer);
        }
        return new Validation(normalized, null, null);
    }

    /** 旧列兼容：第一题的第一个选项。 */
    public static String legacyOptionId(List<Map<String, Object>> answers) {
        if (answers == null || answers.isEmpty()) {
            return null;
        }
        Object optionIds = answers.get(0).get("optionIds");
        if (optionIds instanceof List<?> list && !list.isEmpty() && list.get(0) != null) {
            return String.valueOf(list.get(0));
        }
        return null;
    }

    /** 旧列兼容：第一题的自由文本。 */
    public static String legacyText(List<Map<String, Object>> answers) {
        if (answers == null || answers.isEmpty()) {
            return null;
        }
        Object text = answers.get(0).get("text");
        return text == null ? null : String.valueOf(text);
    }

    /**
     * 续跑观察文本：逐题列出题号、问题、所选选项文案与自由文本。
     * 顺序稳定，供模型一次看到全部答案。
     */
    public static String display(String questionsJson, String answersJson) {
        List<Map<String, Object>> questions = UserInputQuestions.parse(questionsJson);
        List<Map<String, Object>> answers = parse(answersJson);
        if (answers.isEmpty()) {
            return "";
        }
        Map<String, Map<String, Object>> questionById = new LinkedHashMap<>();
        for (Map<String, Object> question : questions) {
            questionById.put(UserInputQuestions.id(question), question);
        }

        StringBuilder display = new StringBuilder();
        int index = 0;
        for (Map<String, Object> answer : answers) {
            index++;
            String questionId = answer.get("questionId") == null ? null : String.valueOf(answer.get("questionId"));
            Map<String, Object> question = questionId == null ? null : questionById.get(questionId);
            if (index > 1) {
                display.append('\n');
            }
            display.append(index).append(". ");
            String header = question == null ? null : UserInputQuestions.header(question);
            if (header != null && !header.isBlank()) {
                display.append('[').append(header).append("] ");
            }
            display.append(question == null ? (questionId == null ? "" : questionId)
                    : UserInputQuestions.questionText(question)).append('：');

            List<String> labels = labels(question, answer.get("optionIds"));
            String text = answer.get("text") == null ? null : String.valueOf(answer.get("text")).trim();
            boolean appended = false;
            if (!labels.isEmpty()) {
                display.append(String.join("、", labels));
                appended = true;
            }
            if (text != null && !text.isEmpty()) {
                if (appended) {
                    display.append("（其他：").append(text).append('）');
                } else {
                    display.append(text);
                }
                appended = true;
            }
            if (!appended) {
                display.append("（未作答）");
            }
        }
        return display.toString();
    }

    private static List<String> labels(Map<String, Object> question, Object rawOptionIds) {
        List<String> labels = new ArrayList<>();
        if (!(rawOptionIds instanceof List<?> optionIds) || question == null) {
            return labels;
        }
        List<Map<String, Object>> options = UserInputQuestions.options(question);
        for (Object rawId : optionIds) {
            String id = rawId == null ? null : String.valueOf(rawId);
            String label = options.stream()
                    .filter(option -> id != null && id.equals(String.valueOf(option.get("id"))))
                    .map(option -> String.valueOf(option.get("label")))
                    .filter(value -> value != null && !value.isBlank())
                    .findFirst()
                    .orElse(id);
            if (label != null && !label.isBlank()) {
                labels.add(label);
            }
        }
        return labels;
    }

    private static String clean(String raw) {
        if (raw == null) {
            return null;
        }
        StringBuilder cleaned = new StringBuilder(raw.length());
        for (int i = 0; i < raw.length(); i++) {
            char value = raw.charAt(i);
            if (value == '\n' || value == '\t') {
                cleaned.append(value);
            } else if (value >= 0x20 && value != 0x7f) {
                cleaned.append(value);
            }
        }
        String text = cleaned.toString().trim();
        return text.isEmpty() ? null : text;
    }

    private static Validation error(String code, String message) {
        return new Validation(List.of(), code, message);
    }
}
