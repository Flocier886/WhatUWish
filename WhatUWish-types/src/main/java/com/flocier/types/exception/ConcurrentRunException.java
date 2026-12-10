package com.flocier.types.exception;

/**
 * 同会话并发 Run 冲突。
 *
 * <p>除 409 业务码与安全文案外，携带已占用会话门的 Run 身份，供客户端定位
 * “打开已有任务 / 等待它完成”，而不是只看到通用冲突。</p>
 */
public class ConcurrentRunException extends ConflictException {

    private final String activeRunId;
    private final String activeSessionId;

    public ConcurrentRunException(String code, String safeMessage, String activeRunId, String activeSessionId) {
        super(code, safeMessage);
        this.activeRunId = activeRunId;
        this.activeSessionId = activeSessionId;
    }

    public String getActiveRunId() {
        return activeRunId;
    }

    public String getActiveSessionId() {
        return activeSessionId;
    }
}
