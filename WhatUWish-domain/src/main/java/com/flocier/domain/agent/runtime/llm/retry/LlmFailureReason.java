package com.flocier.domain.agent.runtime.llm.retry;

/**
 * 失败归因：回答「该不该重试 / 该切模型还是该检查配置」。
 */
public enum LlmFailureReason {

    /** 传输层网络故障（连不上、连接重置、DNS 失败）。 */
    NETWORK_ERROR,
    /** 代理链路故障。 */
    PROXY_ERROR,
    /** TLS 证书校验失败（配置性问题，重试无意义）。 */
    TLS_ERROR,
    /** 请求超时。 */
    TIMEOUT,
    /** 被限流。 */
    RATE_LIMITED,
    /** 上游过载（529 / overloaded）。 */
    PROVIDER_OVERLOADED,
    /** 上游 5xx。 */
    SERVER_ERROR,
    /** 鉴权失败。 */
    AUTH_FAILED,
    /** 请求本身非法。 */
    INVALID_REQUEST,
    /** 上下文超限。 */
    CONTEXT_EXCEEDED,
    /** 模型不存在或不可用。 */
    MODEL_NOT_FOUND,
    /** 请求被取消。 */
    CANCELLED,
    /** 无法归因。 */
    UNKNOWN
}
