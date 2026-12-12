package com.flocier.domain.agent.ledger.model.entity;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 一次完整执行主链路的账本记录。
 * 用来串联同一次 run 下的 LLM、Tool 和 Artifact 明细。
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class RunLedgerEntity {

    /** D-026：Run 创建时解析出的有效步数预算，写入 ext 供执行、终态文案与续跑复用。 */
    public static final String EXT_MAX_STEP = "maxStep";

    /** 本次执行的唯一标识。 */
    private String runId;
    /** 所属会话标识。 */
    private String sessionId;
    /** 外部请求标识。 */
    private String requestId;
    /** 链路追踪标识。 */
    private String traceId;
    /** 当前执行的 Agent 标识。 */
    private String agentId;
    /** 预留的租户标识。 */
    private String tenantId;
    /** 预留的用户标识。 */
    private String userId;
    /** 触发来源，例如 react、workflow、llm。 */
    private String triggerSource;
    /** 执行状态，例如 RUNNING、COMPLETED、FAILED。 */
    private String status;
    /** 执行开始时间。 */
    private Instant startedAt;
    /** 执行结束时间。 */
    private Instant finishedAt;
    /** 错误码。 */
    private String errorCode;
    /** 错误信息。 */
    private String errorMessage;
    /** 本次执行的结果摘要。 */
    private String summary;
    /** Original user input for this Run; a first-class ledger fact. */
    private String queryText;
    /** 幂等键，用于避免重复写入。 */
    private String idempotencyKey;
    /** 本 Run 替代的旧 Run；仅 EDIT/REGENERATE 产生。 */
    private String supersedesRunId;
    /** 替代本 Run 的新 Run；REVERT 时为 null。 */
    private String supersededByRunId;
    /** 本 Run 被替代/回退的时间；null 表示仍在默认视图中可见。 */
    private Instant supersededAt;
    /** 替代模式：EDIT / REGENERATE / REVERT。 */
    private String supersedeMode;
    /** 创建时间。 */
    private Instant createdAt;
    /** 更新时间。 */
    private Instant updatedAt;
    /** 预留扩展字段。 */
    @Builder.Default
    private Map<String, Object> ext = new LinkedHashMap<>();
}
