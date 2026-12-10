package com.flocier.domain.agent.runtime.llm;

import com.flocier.domain.agent.runtime.llm.retry.LlmErrorCode;
import com.flocier.domain.agent.runtime.llm.retry.LlmFailureClassification;
import com.flocier.domain.agent.runtime.llm.retry.LlmFailureClassifier;

/**
 * 把 LLM 失败映射为面向用户的中文提示。
 *
 * <p>只按稳定错误码输出固定文案，绝不拼接上游状态码、provider 响应体或堆栈。</p>
 */
public final class LlmUserFacingError {

    private LlmUserFacingError() {
    }

    public static String messageFor(LlmFailureClassification classification) {
        return messageFor(classification == null ? LlmErrorCode.LLM_REQUEST_FAILED : classification.code());
    }

    public static String messageFor(LlmErrorCode code) {
        if (code == null) {
            return "大模型请求失败，请稍后重试";
        }
        return switch (code) {
            case LLM_TIMEOUT -> "大模型请求超时，请稍后重试";
            case LLM_RATE_LIMITED -> "大模型请求过于频繁，请稍后重试";
            case LLM_SERVER_ERROR -> "大模型服务暂时不可用，请稍后重试";
            case LLM_CONNECTION_FAILED -> "大模型连接中断，请稍后重试";
            case LLM_TLS_ERROR -> "大模型服务证书校验失败，请检查网络或代理配置";
            case LLM_CONTEXT_EXCEEDED -> "对话内容已超出模型可处理的上下文长度，请缩短输入或开启新会话";
            case LLM_INVALID_REQUEST -> "大模型请求参数不被支持，请检查模型配置后重试";
            case LLM_AUTH_FAILED -> "大模型服务鉴权失败，请检查模型密钥配置";
            case LLM_MODEL_NOT_FOUND -> "指定的大模型不可用，请检查模型配置";
            case LLM_CANCELLED -> "运行已取消";
            case LLM_REQUEST_FAILED -> "大模型请求失败，请稍后重试";
        };
    }

    /** 兼容按异常对象直接取文案的调用方；内部先做稳定分类。 */
    public static String toUserMessage(Throwable throwable) {
        if (throwable instanceof LlmCallException callFailure) {
            return callFailure.getUserMessage();
        }
        if (throwable instanceof LlmTimeoutException) {
            return messageFor(LlmErrorCode.LLM_TIMEOUT);
        }
        return messageFor(LlmFailureClassifier.classify(throwable));
    }
}
