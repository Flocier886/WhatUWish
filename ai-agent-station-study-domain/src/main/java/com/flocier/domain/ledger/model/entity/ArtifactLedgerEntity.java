package com.flocier.domain.ledger.model.entity;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 执行过程产物账本记录。
 * 可以记录 LLM 输出、Tool 结果、文件引用、计划结果等关键产物。
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class ArtifactLedgerEntity {

    /** 产物唯一标识。 */
    private String artifactId;
    /** 所属执行 run 标识。 */
    private String runId;
    /** 所属会话标识。 */
    private String sessionId;
    /** 所属请求标识。 */
    private String requestId;
    /** 所属链路追踪标识。 */
    private String traceId;
    /** 产物来源类型，例如 llm、tool。 */
    private String sourceType;
    /** 产物来源记录标识。 */
    private String sourceId;
    /** 产物类型，例如 llm_response、tool_result。 */
    private String artifactType;
    /** 产物名称。 */
    private String artifactName;
    /** 存储类型，例如 inline_summary、file_ref。 */
    private String storageType;
    /** 存储引用。 */
    private String storageRef;
    /** 产物内容摘要。 */
    private String contentSummary;
    /** MIME 类型。 */
    private String mimeType;
    /** 大小信息。 */
    private Long size;
    /** 幂等键。 */
    private String idempotencyKey;
    /** 创建时间。 */
    private Instant createdAt;
    /** 更新时间。 */
    private Instant updatedAt;
    /** 预留扩展字段。 */
    @Builder.Default
    private Map<String, Object> ext = new LinkedHashMap<>();
}
