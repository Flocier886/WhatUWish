package com.flocier.application.agent.runtimeevent.supersede;

/**
 * 替代请求的显式 422 校验失败。
 *
 * <p>与 {@code BadRequestException} 分开，避免把“语义不合法”降级成通用 400；
 * HTTP 边界映射为 422，响应仍保留安全中文文案。</p>
 */
public class SupersedeValidationException extends RuntimeException {

    private final String code;
    private final String safeMessage;

    public SupersedeValidationException(String code, String safeMessage) {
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
