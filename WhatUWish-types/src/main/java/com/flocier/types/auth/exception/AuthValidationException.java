package com.flocier.types.auth.exception;

/** 请求参数或账号状态不满足业务规则，HTTP 边界映射为 400/409，不泄露敏感事实。 */
public class AuthValidationException extends RuntimeException {

    private final String code;

    public AuthValidationException(String code, String message) {
        super(message);
        this.code = code;
    }

    public String getCode() {
        return code;
    }
}
