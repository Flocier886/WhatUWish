package com.flocier.types.auth.exception;

/** 已认证但角色或权限不足，HTTP 边界统一映射为 403。 */
public class AuthorizationException extends RuntimeException {

    private final String code;

    public AuthorizationException(String code) {
        super(code);
        this.code = code;
    }

    public AuthorizationException(String code, String message) {
        super(message);
        this.code = code;
    }

    public String getCode() {
        return code;
    }
}
