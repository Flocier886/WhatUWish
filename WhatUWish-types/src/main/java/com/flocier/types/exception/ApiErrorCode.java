package com.flocier.types.exception;

import lombok.AllArgsConstructor;
import lombok.Getter;

/**
 * 统一错误契约的稳定机器码。HTTP 状态、是否可重试与用户下一步动作由这里唯一决定；
 * 业务码仍保留在响应顶层 code 中，不在这里重复。
 */
@Getter
@AllArgsConstructor
public enum ApiErrorCode {

    VALIDATION_FAILED(400, false, ApiErrorAction.FIX_INPUT, "请求参数有误，请检查后重试"),
    AUTH_REQUIRED(401, false, ApiErrorAction.LOGIN, "请先登录"),
    AUTH_EXPIRED(401, false, ApiErrorAction.LOGIN, "登录已过期，请重新登录"),
    AUTH_FAILED(401, false, ApiErrorAction.FIX_INPUT, "登录名或密码错误"),
    FORBIDDEN(403, false, ApiErrorAction.BACK, "你没有访问此资源的权限"),
    NOT_FOUND(404, false, ApiErrorAction.BACK, "内容不存在或已被删除"),
    METHOD_NOT_ALLOWED(405, false, ApiErrorAction.BACK, "当前操作不被支持"),
    CONFLICT(409, false, ApiErrorAction.REFRESH, "数据状态已变化，请刷新后查看"),
    RUN_NOT_CANCELLABLE(409, false, ApiErrorAction.BACK, "该运行已结束，无法停止"),
    USER_INPUT_NOT_ANSWERABLE(409, false, ApiErrorAction.REFRESH, "该问题已过期或已取消，无法回答"),
    FILE_TOO_LARGE(413, false, ApiErrorAction.FIX_INPUT, "文件超过大小限制"),
    UNSUPPORTED_MEDIA_TYPE(415, false, ApiErrorAction.FIX_INPUT, "不支持的内容类型"),
    RATE_LIMITED(429, true, ApiErrorAction.RETRY, "请求过于频繁，请稍后重试"),
    UPSTREAM_UNAVAILABLE(503, true, ApiErrorAction.RETRY, "服务暂时不可用，请重试"),
    FEATURE_UNAVAILABLE(503, false, ApiErrorAction.BACK, "当前功能未开放"),
    INTERNAL(500, false, ApiErrorAction.CONTACT_SUPPORT, "服务出现异常，请联系支持");

    private final int httpStatus;
    private final boolean retryable;
    private final ApiErrorAction action;
    private final String defaultMessage;

    /** 框架/容器只提供状态时使用的保守回退；明确业务分支应直接选择具体 code。 */
    public static ApiErrorCode fromStatus(int status) {
        return switch (status) {
            case 400 -> VALIDATION_FAILED;
            case 401 -> AUTH_REQUIRED;
            case 403 -> FORBIDDEN;
            case 404 -> NOT_FOUND;
            case 405 -> METHOD_NOT_ALLOWED;
            case 409 -> CONFLICT;
            case 413 -> FILE_TOO_LARGE;
            case 415 -> UNSUPPORTED_MEDIA_TYPE;
            case 429 -> RATE_LIMITED;
            case 502, 503, 504 -> UPSTREAM_UNAVAILABLE;
            default -> INTERNAL;
        };
    }
}
