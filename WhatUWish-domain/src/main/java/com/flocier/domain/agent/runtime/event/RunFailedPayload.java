package com.flocier.domain.agent.runtime.event;

import lombok.Getter;

/** Run 失败事件的受控展示数据。 */
@Getter
public final class RunFailedPayload implements RuntimeEventPayload {

    /** 步数预算耗尽：可继续同一会话；也是 RUN_FAILED 中唯一的 retryable=true 口径。 */
    public static final String MAX_STEPS_REACHED = "MAX_STEPS_REACHED";

    private final String status;
    private final String errorCode;
    private final String errorMessage;
    /** 是否允许用户/调用方基于保留结果继续或重试；派生自稳定 errorCode，不新增信封字段。 */
    private final boolean retryable;

    public RunFailedPayload(String status, String errorCode, String errorMessage) {
        this(status, errorCode, errorMessage, MAX_STEPS_REACHED.equals(errorCode));
    }

    public RunFailedPayload(String status, String errorCode, String errorMessage, boolean retryable) {
        this.status = status;
        this.errorCode = errorCode;
        this.errorMessage = errorMessage;
        this.retryable = retryable;
    }
}
