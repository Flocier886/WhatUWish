package com.flocier.domain.agent.runtime.llm.retry;

import com.flocier.domain.agent.runtime.agent.RunCancelledException;
import com.flocier.domain.agent.runtime.llm.LlmTimeoutException;

import java.io.EOFException;
import java.io.IOException;
import java.net.ConnectException;
import java.net.NoRouteToHostException;
import java.net.PortUnreachableException;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.nio.channels.ClosedChannelException;
import java.security.cert.CertificateException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CancellationException;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeoutException;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 失败事实的底层抽取器：从任意异常对象里读状态码、Retry-After、取消/超时/网络/TLS/超窗信号。
 *
 * <p>优先按异常类型层次判定，只有类型信息缺失时才回退到文案匹配；这样上游改文案不会影响分类结果。</p>
 */
public final class LlmFailureInspector {

    private LlmFailureInspector() {
    }

    private static final Set<Integer> TIMEOUT_STATUS_CODES = Set.of(408, 504, 522, 524);

    private static final Pattern STATUS_IN_MESSAGE = Pattern.compile(
            "(?i)(?:status\\s*code|http\\s*status|response\\s*code|status)[^0-9]{0,20}(\\d{3})");
    private static final Pattern BRACKET_STATUS = Pattern.compile("\\[(\\d{3})]");

    private static final String[] CERT_FAILURE_MARKERS = {
            "certificate_verify_failed",
            "certificate verify failed",
            "hostname mismatch",
            "pkix path building failed",
            "unable to find valid certification path",
            "wrong version number",
            "unsupported protocol",
            "unknown ca",
            "self signed certificate"
    };

    private static final String[] NETWORK_FAILURE_MARKERS = {
            "connection reset",
            "connection aborted",
            "connection closed",
            "connection error",
            "remote end closed",
            "broken pipe",
            "premature close",
            "prematureclose",
            "response ended prematurely",
            "incomplete response",
            "unexpected end-of-input",
            "unexpected_eof",
            "eof",
            "i/o error",
            "protocol error"
    };

    private static final String[] TLS_HANDSHAKE_MARKERS = {
            "handshake", "ssl", "tls"
    };

    private static final String[] CONTEXT_EXCEEDED_MARKERS = {
            "context_length_exceeded",
            "context_window_exceeded",
            "model_context_exceeded",
            "model_context_window_exceeded",
            "prompt is too long",
            "prompt_too_long",
            "maximum context length",
            "context length",
            "context window",
            "too many tokens",
            "reduce the length of the messages",
            "range of input length"
    };

    /** 剥掉 CompletableFuture 包装层，让分类看到真实失败原因。 */
    public static Throwable unwrap(Throwable error) {
        Throwable current = error;
        int guard = 0;
        while ((current instanceof CompletionException || current instanceof ExecutionException)
                && current.getCause() != null
                && current.getCause() != current
                && guard++ < 32) {
            current = current.getCause();
        }
        return current;
    }

    /** 按引用去重展开异常因果链，避免自引用死循环。 */
    public static List<Throwable> causeChain(Throwable error) {
        List<Throwable> chain = new ArrayList<>(4);
        Set<Throwable> seen = Collections.newSetFromMap(new IdentityHashMap<>());
        Throwable current = error;
        while (current != null && seen.add(current)) {
            chain.add(current);
            Throwable next = current.getCause();
            current = next == current ? null : next;
        }
        return chain;
    }

    /** HTTP 状态码：先读异常自带字段，再反射读 Spring/WebClient 异常，最后才是带上下文的关键字兜底。 */
    public static Integer statusCode(Throwable error) {
        for (Throwable current : causeChain(unwrap(error))) {
            Integer reflected = reflectStatusCode(current);
            if (reflected != null) {
                return reflected;
            }
        }
        return null;
    }

    private static Integer reflectStatusCode(Throwable throwable) {
        Integer normalized = coerceStatusCode(invokeNoArg(throwable, "getStatusCode"));
        if (normalized != null) {
            return normalized;
        }
        normalized = coerceStatusCode(invokeNoArg(throwable, "getRawStatusCode"));
        if (normalized != null) {
            return normalized;
        }
        Object response = invokeNoArg(throwable, "getResponse");
        if (response != null) {
            normalized = coerceStatusCode(invokeNoArg(response, "getStatusCode"));
            if (normalized != null) {
                return normalized;
            }
        }
        String message = throwable.getMessage();
        if (message == null) {
            return null;
        }
        Matcher matcher = STATUS_IN_MESSAGE.matcher(message);
        if (matcher.find()) {
            return normalizeHttpStatus(Integer.parseInt(matcher.group(1)));
        }
        if (message.toLowerCase(Locale.ROOT).contains("status")) {
            matcher = BRACKET_STATUS.matcher(message);
            if (matcher.find()) {
                return normalizeHttpStatus(Integer.parseInt(matcher.group(1)));
            }
        }
        return null;
    }

    private static Integer coerceStatusCode(Object value) {
        if (value == null) {
            return null;
        }
        if (value instanceof Integer integer) {
            return normalizeHttpStatus(integer);
        }
        if (value instanceof Number number) {
            return normalizeHttpStatus(number.intValue());
        }
        Object inner = invokeNoArg(value, "value");
        if (inner instanceof Number number) {
            return normalizeHttpStatus(number.intValue());
        }
        String text = String.valueOf(value);
        if (text.matches("\\d{3}")) {
            return normalizeHttpStatus(Integer.parseInt(text));
        }
        return null;
    }

    private static Integer normalizeHttpStatus(Integer value) {
        return value != null && value >= 100 && value <= 599 ? value : null;
    }

    /** 取消判定：类型层次 + 本域取消异常。 */
    public static boolean isCancellation(Throwable error) {
        for (Throwable current : causeChain(unwrap(error))) {
            if (current instanceof RunCancelledException
                    || current instanceof CancellationException
                    || current instanceof InterruptedException) {
                return true;
            }
            if ("AbortError".equals(current.getClass().getSimpleName())) {
                return true;
            }
        }
        return false;
    }

    /** 超时判定：本域超时异常、稳定状态码与 Java 异常类型层次。 */
    public static boolean isTimeout(Throwable error, Integer statusCode) {
        if (statusCode != null && TIMEOUT_STATUS_CODES.contains(statusCode)) {
            return true;
        }
        for (Throwable current : causeChain(unwrap(error))) {
            if (current instanceof LlmTimeoutException
                    || current instanceof SocketTimeoutException
                    || current instanceof TimeoutException) {
                return true;
            }
            // JDK HttpClient 的 HttpTimeoutException 不在 TimeoutException 层级内。
            if ("java.net.http.HttpTimeoutException".equals(current.getClass().getName())) {
                return true;
            }
            String message = current.getMessage();
            if (message != null) {
                String lower = message.toLowerCase(Locale.ROOT);
                if (lower.contains("timed out") || lower.contains("timeout")) {
                    return true;
                }
            }
        }
        return false;
    }

    /** TLS 证书校验失败：配置性问题，重试主模型不会成功。 */
    public static boolean isCertificateValidationFailure(Throwable error) {
        for (Throwable current : causeChain(unwrap(error))) {
            if (current instanceof CertificateException
                    || current instanceof java.security.cert.CertPathValidatorException) {
                return true;
            }
            String typeName = current.getClass().getName();
            if (typeName.startsWith("sun.security.validator.")
                    || typeName.contains("CertPathValidatorException")) {
                return true;
            }
            String message = current.getMessage();
            if (message != null && containsAny(message.toLowerCase(Locale.ROOT), CERT_FAILURE_MARKERS)) {
                return true;
            }
        }
        return false;
    }

    /** TLS 握手被打断（服务端终止/连接重置），属可重试瞬态故障；证书校验失败由前一个方法拦截。 */
    public static boolean isTlsHandshakeInterrupt(Throwable error) {
        if (isCertificateValidationFailure(error)) {
            return false;
        }
        for (Throwable current : causeChain(unwrap(error))) {
            if (isTlsThrowable(current)) {
                return true;
            }
            String message = current.getMessage();
            if (message != null && containsAny(message.toLowerCase(Locale.ROOT), TLS_HANDSHAKE_MARKERS)) {
                return true;
            }
        }
        return false;
    }

    private static boolean isTlsThrowable(Throwable throwable) {
        Class<?> type = throwable.getClass();
        while (type != null) {
            String name = type.getName();
            if (name.startsWith("javax.net.ssl.")
                    || name.contains("SSLException")) {
                return true;
            }
            type = type.getSuperclass();
        }
        return false;
    }

    /** 网络故障：Java 异常类型层次与常见连接中断文案。 */
    public static boolean isNetworkFailure(Throwable error) {
        for (Throwable current : causeChain(unwrap(error))) {
            if (current instanceof ConnectException
                    || current instanceof UnknownHostException
                    || current instanceof NoRouteToHostException
                    || current instanceof PortUnreachableException
                    || current instanceof SocketException
                    || current instanceof EOFException
                    || current instanceof ClosedChannelException) {
                return true;
            }
            if (current instanceof IOException && !isTlsThrowable(current)) {
                return true;
            }
            String message = current.getMessage();
            if (message != null && containsAny(message.toLowerCase(Locale.ROOT), NETWORK_FAILURE_MARKERS)) {
                return true;
            }
        }
        return false;
    }

    /** 上下文窗口超限：稳定 code 优先，其次 provider 契约文案。 */
    public static boolean isContextExceededFailure(Throwable error) {
        for (Throwable current : causeChain(unwrap(error))) {
            if (isContextExceededCode(invokeNoArg(current, "code"))
                    || isContextExceededCode(invokeNoArg(current, "getCode"))) {
                return true;
            }
            String message = current.getMessage();
            if (message != null) {
                String lower = message.toLowerCase(Locale.ROOT);
                if (isContextExceededMessage(lower)) {
                    return true;
                }
            }
        }
        return false;
    }

    private static boolean isContextExceededCode(Object value) {
        if (!(value instanceof String text) || text.isBlank()) {
            return false;
        }
        String lower = text.toLowerCase(Locale.ROOT);
        return CONTEXT_EXCEEDED_MARKERS[0].equals(lower)
                || CONTEXT_EXCEEDED_MARKERS[1].equals(lower)
                || CONTEXT_EXCEEDED_MARKERS[2].equals(lower)
                || CONTEXT_EXCEEDED_MARKERS[3].equals(lower);
    }

    private static boolean isContextExceededMessage(String message) {
        if (message == null || message.isEmpty()) {
            return false;
        }
        if (containsAny(message, CONTEXT_EXCEEDED_MARKERS)) {
            return true;
        }
        return message.contains("context") && message.contains("exceed");
    }

    /** provider 是否显式标注了可重试。 */
    public static boolean isProviderMarkedRetryable(Throwable error) {
        for (Throwable current : causeChain(unwrap(error))) {
            Object value = invokeNoArg(current, "isRetryable");
            if (value instanceof Boolean bool) {
                return bool;
            }
            value = invokeNoArg(current, "getRetryable");
            if (value instanceof Boolean bool) {
                return bool;
            }
        }
        return false;
    }

    /** 响应头：反射读 Spring HttpHeaders / WebClient 异常；读不到返回空表。 */
    public static Map<String, String> responseHeaders(Throwable error) {
        for (Throwable current : causeChain(unwrap(error))) {
            Map<String, String> headers = coerceHeaders(invokeNoArg(current, "getResponseHeaders"));
            if (headers != null) {
                return headers;
            }
            headers = coerceHeaders(invokeNoArg(current, "getHeaders"));
            if (headers != null) {
                return headers;
            }
            Object response = invokeNoArg(current, "getResponse");
            if (response != null) {
                headers = coerceHeaders(invokeNoArg(response, "getHeaders"));
                if (headers != null) {
                    return headers;
                }
            }
        }
        return Map.of();
    }

    @SuppressWarnings("unchecked")
    private static Map<String, String> coerceHeaders(Object value) {
        if (!(value instanceof Map<?, ?> map) || map.isEmpty()) {
            return null;
        }
        Map<String, String> result = new LinkedHashMap<>();
        for (Map.Entry<?, ?> entry : map.entrySet()) {
            if (!(entry.getKey() instanceof String key)) {
                continue;
            }
            Object raw = entry.getValue();
            String headerValue = raw instanceof List<?> list
                    ? (list.isEmpty() ? null : String.valueOf(list.get(0)))
                    : (raw == null ? null : String.valueOf(raw));
            if (headerValue != null) {
                result.put(key, headerValue);
            }
        }
        return result.isEmpty() ? null : result;
    }

    /** Retry-After 解析；provider 明确返回 {@code x-should-retry: false} 时不驱动等待。 */
    public static Long parseRetryAfterMs(Map<String, String> headers) {
        if (headers == null || headers.isEmpty()) {
            return null;
        }
        String shouldRetry = findHeader(headers, "x-should-retry");
        if (shouldRetry != null) {
            String normalized = shouldRetry.trim().toLowerCase(Locale.ROOT);
            if ("false".equals(normalized) || "0".equals(normalized)) {
                return null;
            }
        }
        Long numericMs = parseNumericHeader(findHeader(headers, "retry-after-ms"));
        if (numericMs != null) {
            return numericMs;
        }
        String value = findHeader(headers, "retry-after");
        if (value == null || value.isBlank()) {
            return null;
        }
        value = value.trim();
        try {
            double seconds = Double.parseDouble(value);
            return Math.max(0L, Math.round(seconds * 1000d));
        } catch (NumberFormatException ignore) {
            // 不是秒数，继续按 HTTP-date 解析。
        }
        try {
            long epochMs = java.time.ZonedDateTime.parse(value, java.time.format.DateTimeFormatter.RFC_1123_DATE_TIME)
                    .toInstant().toEpochMilli();
            return Math.max(0L, epochMs - System.currentTimeMillis());
        } catch (Exception ignore) {
            return null;
        }
    }

    private static Long parseNumericHeader(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        try {
            return Math.max(0L, Math.round(Double.parseDouble(value.trim())));
        } catch (NumberFormatException ignore) {
            return null;
        }
    }

    private static String findHeader(Map<String, String> headers, String name) {
        for (Map.Entry<String, String> entry : headers.entrySet()) {
            if (entry.getKey() != null && entry.getKey().toLowerCase(Locale.ROOT).equals(name)) {
                return entry.getValue();
            }
        }
        return null;
    }

    static boolean containsAny(String text, String[] markers) {
        if (text == null || text.isEmpty()) {
            return false;
        }
        for (String marker : markers) {
            if (text.contains(marker)) {
                return true;
            }
        }
        return false;
    }

    /** 反射调用无参方法；失败返回 null，只表示「读不到」而非错误。 */
    private static Object invokeNoArg(Object target, String methodName) {
        if (target == null) {
            return null;
        }
        try {
            java.lang.reflect.Method method = target.getClass().getMethod(methodName);
            method.trySetAccessible();
            return method.invoke(target);
        } catch (Exception ignore) {
            return null;
        }
    }
}
