package com.flocier.domain.agent.runtime.skill;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Skill 执行结果。
 * 每次 skill 执行都必须有结果，但只有部分 skill 会产生产物引用。
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class SkillExecutionResult {

    /** 执行是否成功。 */
    private boolean success;
    /** 最终回答。 */
    private String finalAnswer;
    /** 执行摘要。 */
    private String summary;
    /** 结构化输出。 */
    @Builder.Default
    private Map<String, Object> structuredOutput = new LinkedHashMap<>();
    /** 产物引用列表。 */
    @Builder.Default
    private List<String> artifactRefs = new ArrayList<>();
    /** 使用过的工具列表。 */
    @Builder.Default
    private List<String> usedTools = new ArrayList<>();
    /** 状态。 */
    private String status;
    /** 错误码。 */
    private String errorCode;
    /** 错误信息。 */
    private String errorMessage;
    /** 本次 skill execution 标识。 */
    private String skillExecutionId;
    /** skill 名称。 */
    private String skillName;
    /** 账本摘要预留字段。 */
    private String skillResultSummary;
}
