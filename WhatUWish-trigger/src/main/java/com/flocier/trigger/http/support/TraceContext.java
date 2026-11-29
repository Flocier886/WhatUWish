package com.flocier.trigger.http.support;

import org.slf4j.MDC;

import java.util.UUID;
import java.util.regex.Pattern;

/**
 * HTTP 请求 traceId 的统一来源。MDC key 沿用日志已有的 `trace-id`，
 * 保证响应体、响应头与服务端日志三处一致。
 */
public final class TraceContext {

    public static final String MDC_KEY = "trace-id";
    public static final String HEADER_NAME = "X-Trace-Id";
    public static final String REQUEST_ID_HEADER = "X-Request-Id";
    public static final String ATTRIBUTE_NAME = TraceContext.class.getName() + ".traceId";

    private static final Pattern SAFE_REQUEST_ID = Pattern.compile("[A-Za-z0-9._-]{1,64}");

    private TraceContext() {
    }

    public static String currentTraceId() {
        return MDC.get(MDC_KEY);
    }

    /** 没有过滤器（如直接单测 handler）时也保证 header 与 body 使用同一个值。 */
    public static String currentOrNew() {
        String current = currentTraceId();
        return hasText(current) ? current : generate();
    }

    /** 优先级：已有 MDC → 请求头 X-Request-Id → 服务端 UUID。 */
    public static String resolve(String requestId) {
        String current = currentTraceId();
        if (hasText(current)) {
            return current;
        }
        String sanitized = sanitize(requestId);
        return sanitized != null ? sanitized : generate();
    }

    public static String sanitize(String candidate) {
        if (!hasText(candidate)) {
            return null;
        }
        String trimmed = candidate.trim();
        return SAFE_REQUEST_ID.matcher(trimmed).matches() ? trimmed : null;
    }

    public static String generate() {
        return UUID.randomUUID().toString().replace("-", "");
    }

    public static String attach(String traceId) {
        String previous = MDC.get(MDC_KEY);
        MDC.put(MDC_KEY, traceId);
        return previous;
    }

    public static void restore(String previous) {
        if (hasText(previous)) {
            MDC.put(MDC_KEY, previous);
        } else {
            MDC.remove(MDC_KEY);
        }
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
