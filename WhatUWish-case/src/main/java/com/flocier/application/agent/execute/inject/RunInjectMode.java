package com.flocier.application.agent.execute.inject;

import java.util.Locale;

/** 运行中指导的受理结果；wireName 是 HTTP 契约中的稳定小写枚举。 */
public enum RunInjectMode {
    QUEUED,
    NEW_RUN,
    CANCELLING,
    WAITING_USER_INPUT;

    public String wireName() {
        return name().toLowerCase(Locale.ROOT);
    }
}
