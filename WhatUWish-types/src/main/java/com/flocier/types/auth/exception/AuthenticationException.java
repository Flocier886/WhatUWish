package com.flocier.types.auth.exception;

/** 未认证或凭证无效，HTTP 边界统一映射为 401。 */
public class AuthenticationException extends RuntimeException {

    private final String code;

    public AuthenticationException(String code) {
        super(code);
        this.code = code;
    }

    public AuthenticationException(String code, String message) {
        super(message);
        this.code = code;
    }

    public String getCode() {
        return code;
    }
}
