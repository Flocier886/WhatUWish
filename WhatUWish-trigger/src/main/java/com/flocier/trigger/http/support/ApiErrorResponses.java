package com.flocier.trigger.http.support;

import com.flocier.api.response.ApiError;
import com.flocier.api.response.Response;
import com.flocier.types.exception.ApiErrorCode;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;

/** 统一构造失败响应：保留顶层 code/info/data，附加 error 与 X-Trace-Id。 */
public final class ApiErrorResponses {

    private ApiErrorResponses() {
    }

    public static <T> ResponseEntity<Response<T>> entity(ApiErrorCode code, String legacyCode, String message) {
        return entity(code, legacyCode, message, code.getHttpStatus());
    }

    public static <T> ResponseEntity<Response<T>> entity(ApiErrorCode code, String legacyCode, String message,
                                                         int status) {
        String traceId = TraceContext.currentOrNew();
        return ResponseEntity.status(status)
                .contentType(MediaType.APPLICATION_JSON)
                .header(TraceContext.HEADER_NAME, traceId)
                .body(body(code, legacyCode, message, status, traceId));
    }

    public static <T> Response<T> body(ApiErrorCode code, String legacyCode, String message, int status,
                                       String traceId) {
        String resolvedMessage = hasText(message) ? message : code.getDefaultMessage();
        ApiError error = ApiError.builder()
                .code(code.name())
                .message(resolvedMessage)
                .retryable(code.isRetryable())
                .traceId(traceId)
                .action(code.getAction().name())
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
