package com.flocier.domain.agent.runtime.userinput;

import com.alibaba.fastjson.JSON;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** 选项 JSON 的稳定读写；对外字段固定为 id/label/description。 */
public final class UserInputOptions {

    private UserInputOptions() { }

    public static String toJson(List<Map<String, Object>> options) {
        return options == null || options.isEmpty() ? null : JSON.toJSONString(options);
    }

    public static List<Map<String, Object>> parse(String json) {
        if (json == null || json.isBlank()) return List.of();
        try {
            List<Map<String, Object>> parsed = new ArrayList<>();
            for (Object item : JSON.parseArray(json)) {
                if (item instanceof Map<?, ?> map) {
                    Map<String, Object> option = new LinkedHashMap<>();
                    option.put("id", map.get("id"));
                    option.put("label", map.get("label"));
                    if (map.get("description") != null) option.put("description", map.get("description"));
                    parsed.add(option);
                }
            }
            return parsed;
        } catch (RuntimeException malformed) {
            return List.of();
        }
    }

    /** 续跑观察展示：优先选项 label，其次自由文本；绝不返回空串。 */
    public static String answerDisplay(UserInputRequestRecord record) {
        if (record != null && record.getAnswersJson() != null && !record.getAnswersJson().isBlank()) {
            String multi = UserInputAnswers.display(record.getQuestionsJson(), record.getAnswersJson());
            if (!multi.isBlank()) {
                return multi;
            }
        }
        String optionId = record == null ? null : record.getAnswerOptionId();
        if (optionId != null && !optionId.isBlank()) {
            for (Map<String, Object> option : parse(record.getOptionsJson())) {
                if (optionId.equals(String.valueOf(option.get("id")))) {
                    String label = option.get("label") == null ? null : String.valueOf(option.get("label"));
                    if (label != null && !label.isBlank()) return label;
                }
            }
        }
        String text = record.getAnswerText();
        return text == null ? "" : text.trim();
    }
}
