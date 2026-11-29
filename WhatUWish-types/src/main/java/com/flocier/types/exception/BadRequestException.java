package com.flocier.types.exception;

/**
 * 唯一允许把 400 文案透出到响应的显式异常。safeMessage 必须是可直接展示的中文安全文案；
 * 泛型 IllegalArgumentException 不会透出原始 message。
 */
public class BadRequestException extends RuntimeException {

    private final String code;
    private final String safeMessage;

    public BadRequestException(String safeMessage) {
        this("400", safeMessage);
    }

    public BadRequestException(String code, String safeMessage) {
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
