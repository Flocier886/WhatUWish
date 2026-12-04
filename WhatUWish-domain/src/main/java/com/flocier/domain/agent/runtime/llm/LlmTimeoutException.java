package com.flocier.domain.agent.runtime.llm;

import java.net.SocketTimeoutException;
import java.net.http.HttpTimeoutException;
import java.util.concurrent.TimeoutException;

/**
 * LLM 调用超时的稳定异常。调用方不应把它当成普通模型错误重试。
 */
public class LlmTimeoutException extends RuntimeException {

    public static final String ERROR_CODE = "LLM_TIMEOUT";

    public LlmTimeoutException(String message, Throwable cause) {
        super(message, cause);
    }

    public String getErrorCode() {
        return ERROR_CODE;
    }

    /** 兼容不同 HTTP 客户端的超时异常包装。 */
    public static boolean isTimeout(Throwable failure) {
        Throwable current = failure;
        while (current != null) {
            if (current instanceof HttpTimeoutException
                    || current instanceof SocketTimeoutException
                    || current instanceof TimeoutException) {
                return true;
            }
            current = current.getCause() == current ? null : current.getCause();
        }
        return false;
    }
}
