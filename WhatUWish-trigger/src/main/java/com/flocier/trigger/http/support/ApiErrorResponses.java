package com.flocier.trigger.http.support;

import com.flocier.api.response.ApiError;
import com.flocier.api.response.Response;
import com.flocier.types.exception.ApiErrorCode;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;

import java.util.Map;

/** 统一构造失败响应：保留顶层 code/info/data，附加 error 与 X-Trace-Id。 */
public final class ApiErrorResponses {

    private ApiErrorResponses() {
    }

    public static <T> ResponseEntity<Response<T>> entity(ApiErrorCode code, String legacyCode, String message) {
        return entity(code, legacyCode, message, code.getHttpStatus(), null);
    }

    public static <T> ResponseEntity<Response<T>> entity(ApiErrorCode code, String legacyCode, String message,
                                                         int status) {
        return entity(code, legacyCode, message, status, null);
    }

    /** 带结构化 details 的失败响应；details 为空时不输出该字段。 */
    public static <T> ResponseEntity<Response<T>> entity(ApiErrorCode code, String legacyCode, String message,
                                                         Map<String, Object> details) {
        return entity(code, legacyCode, message, code.getHttpStatus(), details);
    }

    public static <T> ResponseEntity<Response<T>> entity(ApiErrorCode code, String legacyCode, String message,
                                                         int status, Map<String, Object> details) {
        return entity(code, legacyCode, message, status, details, TraceContext.currentOrNew());
    }

    /**
     * 复用调用方已解析的 traceId，保证日志与响应体/响应头使用同一个值；
     * 为空时仍回退到当前上下文或新生成一个。
     */
    public static <T> ResponseEntity<Response<T>> entity(ApiErrorCode code, String legacyCode, String message,
                                                         int status, Map<String, Object> details, String traceId) {
        String resolvedTraceId = traceId == null || traceId.isBlank()
                ? TraceContext.currentOrNew() : traceId;
        return ResponseEntity.status(status)
                .contentType(MediaType.APPLICATION_JSON)
                .header(TraceContext.HEADER_NAME, resolvedTraceId)
                .body(body(code, legacyCode, message, status, resolvedTraceId, details));
    }

    public static <T> Response<T> body(ApiErrorCode code, String legacyCode, String message, int status,
                                       String traceId) {
        return body(code, legacyCode, message, status, traceId, null);
    }

    public static <T> Response<T> body(ApiErrorCode code, String legacyCode, String message, int status,
                                       String traceId, Map<String, Object> details) {
        String resolvedMessage = hasText(message) ? message : code.getDefaultMessage();
        ApiError error = ApiError.builder()
                .code(code.name())
                .message(resolvedMessage)
                .retryable(code.isRetryable())
                .traceId(traceId)
                .action(code.getAction().name())
                .details(details)
                .build();
        return Response.<T>builder()
                .code(hasText(legacyCode) ? legacyCode : String.valueOf(status))
                .info(resolvedMessage)
                .data(null)
                .error(error)
                .build();
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
