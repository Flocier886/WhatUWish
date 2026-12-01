package com.flocier.domain.agent.runtime.userinput;

/** 用户输入请求状态；过期采用读取/回答时的惰性判定。 */
public final class UserInputRequestStatuses {
    public static final String PENDING = "PENDING";
    public static final String ANSWERED = "ANSWERED";
    public static final String EXPIRED = "EXPIRED";
    public static final String CANCELLED = "CANCELLED";

    private UserInputRequestStatuses() { }
}
