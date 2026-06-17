package com.flocier.domain.agent.runtime.agent.tool.impl;

import lombok.Builder;
import lombok.Data;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Python 工具结果载体。
 * 显式区分完整返回体与主智能体继续推理时使用的 observation，
 * 避免把 service、endpoint、metadata 等包装字段直接灌入 prompt。
 */
@Data
@Builder
public class PythonToolResultPayload {

    /**
     * 供主智能体继续推理的紧凑 observation。
     */
    private String llmObservation;

    /**
     * 完整工具结果文本，可用于日志、调试与兼容展示。
     */
    private String toolResult;

    /**
     * 工具是否执行成功。
     */
    private boolean success;

    /**
     * 工具错误码。
     */
    private String errorCode;

    /**
     * 工具错误信息。
     */
    private String errorMessage;

    /**
     * 完整包装结果，保留 service、endpoint、output、structured 等字段。
     */
    @Builder.Default
    private Map<String, Object> rawPayload = new LinkedHashMap<>();

    /**
     * Python 工具返回的结构化结果。
     */
    @Builder.Default
    private Map<String, Object> structured = new LinkedHashMap<>();

    /**
     * Python 工具返回的产物列表。
     */
    @Builder.Default
    private List<Map<String, Object>> artifacts = new ArrayList<>();

    /**
     * 额外元数据。
     */
    @Builder.Default
    private Map<String, Object> metadata = new LinkedHashMap<>();
}
