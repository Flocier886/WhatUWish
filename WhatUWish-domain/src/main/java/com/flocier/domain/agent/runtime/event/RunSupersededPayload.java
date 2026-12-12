package com.flocier.domain.agent.runtime.event;

import lombok.Getter;

import java.time.Instant;

/**
 * Run 被替代/回退的受控展示数据。
 *
 * <p>{@code runId} 始终是被替代的旧 Run；{@code supersededByRunId} 在 EDIT/REGENERATE
 * 时指向新 Run，REVERT 时为 null。事件信封的 runId 在实时流中可能是新 Run，
 * 前端应以 payload 中的 runId 识别被隐藏的旧 Run。</p>
 */
@Getter
public final class RunSupersededPayload implements RuntimeEventPayload {

    private final String runId;
    private final String supersededByRunId;
    /** EDIT / REGENERATE / REVERT。 */
    private final String mode;
    private final Instant supersededAt;
    private final String reason;

    public RunSupersededPayload(String runId, String supersededByRunId, String mode,
                                Instant supersededAt, String reason) {
        this.runId = runId;
        this.supersededByRunId = supersededByRunId;
        this.mode = mode;
        this.supersededAt = supersededAt;
        this.reason = reason;
    }
}
