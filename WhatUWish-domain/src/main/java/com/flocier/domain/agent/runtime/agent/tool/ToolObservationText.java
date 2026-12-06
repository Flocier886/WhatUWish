package com.flocier.domain.agent.runtime.agent.tool;

import com.alibaba.fastjson.JSON;
import org.apache.commons.lang3.StringUtils;

import java.util.List;
import java.util.Map;

/**
 * T-10b：未注册投影器的工具走统一、可读的 observation 序列化。
 * 不做业务语义解释，也不把对象整体伪装成“成功”。
 */
public final class ToolObservationText {

    private ToolObservationText() {
    }

    public static String serialize(Object payload) {
        if (payload == null) {
            return "";
        }
        if (payload instanceof CharSequence text) {
            return text.toString();
        }
        if (payload instanceof Map<?, ?> map) {
            StringBuilder text = new StringBuilder();
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                if (entry.getKey() == null) continue;
                if (text.length() > 0) text.append('\n');
                text.append(entry.getKey()).append(": ").append(value(entry.getValue()));
            }
            return text.toString();
        }
        if (payload instanceof List<?> list) {
            StringBuilder text = new StringBuilder();
            for (Object item : list) {
                if (text.length() > 0) text.append('\n');
                text.append("- ").append(value(item));
            }
            return text.toString();
        }
        return String.valueOf(payload);
    }

    private static String value(Object value) {
        if (value == null) {
            return "";
        }
        if (value instanceof CharSequence || value instanceof Number || value instanceof Boolean) {
            return String.valueOf(value);
        }
        try {
            return JSON.toJSONString(value);
        } catch (Exception ignored) {
            return StringUtils.defaultString(String.valueOf(value));
        }
    }
}
