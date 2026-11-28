package com.flocier.types.auth.exception;

/**
 * 资源不属于当前用户。对外统一表现为「不存在」，隐藏资源存在性；
 * HTTP 边界映射为 404，而不是 403。
 */
public class ResourceAccessDeniedException extends RuntimeException {

    private final String code;

    public ResourceAccessDeniedException(String code) {
        super(code);
        this.code = code;
    }

    public ResourceAccessDeniedException(String code, String message) {
        super(message);
        this.code = code;
    }

    public String getCode() {
        return code;
    }
}
