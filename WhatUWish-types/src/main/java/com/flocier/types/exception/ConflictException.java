package com.flocier.types.exception;

/** 显式 409 业务冲突；safeMessage 必须是可直接展示的中文安全文案。 */
public class ConflictException extends RuntimeException {

    private final String code;
    private final String safeMessage;

    public ConflictException(String code, String safeMessage) {
        super(safeMessage);
        this.code = code;
        this.safeMessage = safeMessage;
    }

    public String getCode() {
        return code;
    }

    public String getSafeMessage() {
        return safeMessage;
    }
}
