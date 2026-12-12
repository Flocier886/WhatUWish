package com.flocier.domain.agent.runtime.event;

import lombok.Getter;

/**
 * 一次瞬态失败后的重试/备用模型切换（non-terminal）。
 *
 * <p>{@code attempt} 为即将执行的新尝试序号（1-based），{@code delayMs} 为等待时间；
 * 切换到备用模型时 delayMs=0。</p>
 */
@Getter
public final class LlmRetryPayload implements RuntimeEventPayload {

    private final Integer attempt;
    private final Integer maxAttempts;
    /** 等待毫秒数；0 表示立即切换备用模型。 */
    private final Long delayMs;
    private final String errorCode;
    private final String model;

    public LlmRetryPayload(Integer attempt, Integer maxAttempts, Long delayMs, String errorCode, String model) {
        this.attempt = attempt;
        this.maxAttempts = maxAttempts;
        this.delayMs = delayMs;
        this.errorCode = errorCode;
        this.model = model;
    }
}
