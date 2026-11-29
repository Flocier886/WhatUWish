package com.flocier.domain.agent.runtime.event;

import lombok.Getter;

/** 用户主动停止运行事件的受控展示数据；不携带错误或堆栈语义。 */
@Getter
public final class RunCancelledPayload implements RuntimeEventPayload {

    private final String status;
    private final String message;

    public RunCancelledPayload(String status, String message) {
        this.status = status;
        this.message = message;
    }
}
