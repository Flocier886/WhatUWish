package com.flocier.domain.agent.runtime.userinput;

import com.alibaba.fastjson.JSON;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 提问快照（questions_json）的稳定读写与旧单题兼容。
 *
 * <p>规范字段固定为 id/header/question/options/multiSelect/allowOther；旧记录没有
 * questions_json 时由 {@link #resolve} 从旧列合成单题，保证旧 replay/旧客户端继续可读。</p>
 */
public final class UserInputQuestions {

    public static final int MAX_QUESTIONS = 4;
    public static final int MAX_HEADER = 20;
    public static final int MAX_QUESTION = 2000;
    public static final int MAX_OPTIONS = 6;
    public static final int MAX_LABEL = 80;
    public static final int MAX_DESCRIPTION = 200;

    private UserInputQuestions() {
    }

    public static String toJson(List<Map<String, Object>> questions) {
        return questions == null || questions.isEmpty() ? null : JSON.toJSONString(questions);
    }

    /** 读取规范问题数组；格式损坏时返回空列表，由调用方回退旧列。 */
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
                String question = sanitize(text(map.get("question")));
                if (question == null || question.isBlank()) {
                    continue;
                }
                Map<String, Object> normalized = new LinkedHashMap<>();
                String id = sanitize(text(map.get("id")));
                normalized.put("id", id == null || id.isBlank() ? "q" + (parsed.size() + 1) : id);
                String header = sanitize(text(map.get("header")));
                if (header != null && !header.isBlank()) {
                    normalized.put("header", header);
                }
                normalized.put("question", question);
                normalized.put("options", options(map.get("options")));
                normalized.put("multiSelect", bool(map.get("multiSelect"), false));
                normalized.put("allowOther", bool(map.get("allowOther"), true));
                parsed.add(normalized);
            }
            return parsed;
        } catch (RuntimeException malformed) {
            return List.of();
        }
    }

    /** 优先 questions_json；没有时把旧 question/options_json/allow_free_text 合成为单题。 */
    public static List<Map<String, Object>> resolve(UserInputRequestRecord record) {
        if (record == null) {
            return List.of();
        }
        List<Map<String, Object>> stored = parse(record.getQuestionsJson());
        if (!stored.isEmpty()) {
            return stored;
        }
        String question = record.getQuestion();
        if (question == null || question.isBlank()) {
            return List.of();
        }
        boolean allowFreeText = record.getAllowFreeText() == null || record.getAllowFreeText();
        return List.of(legacy(question, UserInputOptions.parse(record.getOptionsJson()), allowFreeText));
    }

    /** 旧单题 payload 的规范投影：id=q1、单选、allowOther 沿用 allowFreeText。 */
    public static Map<String, Object> legacy(String question, List<Map<String, Object>> options,
                                             boolean allowFreeText) {
        Map<String, Object> normalized = new LinkedHashMap<>();
        normalized.put("id", "q1");
        normalized.put("question", question);
        normalized.put("options", options == null ? List.of() : options);
        normalized.put("multiSelect", false);
        normalized.put("allowOther", allowFreeText);
        return normalized;
    }

    public static String id(Map<String, Object> question) {
        return text(question == null ? null : question.get("id"));
    }

    public static String header(Map<String, Object> question) {
        return text(question == null ? null : question.get("header"));
    }

    public static String questionText(Map<String, Object> question) {
        return text(question == null ? null : question.get("question"));
    }

    public static List<Map<String, Object>> options(Map<String, Object> question) {
        return question == null ? List.of() : options(question.get("options"));
    }

    public static boolean multiSelect(Map<String, Object> question) {
        return question != null && bool(question.get("multiSelect"), false);
    }

    public static boolean allowOther(Map<String, Object> question) {
        return question == null || bool(question.get("allowOther"), true);
    }

    /** 规范化选项数组；非数组返回空列表，跳过没有文案的非法项。 */
    public static List<Map<String, Object>> options(Object raw) {
        if (!(raw instanceof List<?> items)) {
            return List.of();
        }
        List<Map<String, Object>> options = new ArrayList<>();
        int index = 0;
        for (Object item : items) {
            if (!(item instanceof Map<?, ?> map)) {
                continue;
            }
            index++;
            String label = sanitize(text(map.get("label")));
            if (label == null || label.isBlank()) {
                continue;
            }
            Map<String, Object> option = new LinkedHashMap<>();
            String id = sanitize(text(map.get("id")));
            option.put("id", id == null || id.isBlank() ? "opt_" + index : id);
            option.put("label", label);
            String description = sanitize(text(map.get("description")));
            if (description != null && !description.isBlank()) {
                option.put("description", description);
            }
            options.add(option);
        }
        return options;
    }

    /** 用户可见文本：去控制字符，保留换行与制表。 */
    public static String sanitize(String raw) {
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
        return cleaned.toString().trim();
    }

    private static String text(Object raw) {
        return raw == null ? null : String.valueOf(raw);
    }

    private static boolean bool(Object raw, boolean defaultValue) {
        if (raw == null) {
            return defaultValue;
        }
        if (raw instanceof Boolean value) {
            return value;
        }
        return Boolean.parseBoolean(String.valueOf(raw));
    }
}
