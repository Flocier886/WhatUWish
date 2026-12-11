package com.flocier.domain.agent.runtime.llm;

import org.springframework.ai.openai.OpenAiChatModel;

/**
 * 根据已解析模型与超时参数构造可调用的 OpenAI-compatible ChatModel。
 *
 * <p>端口只描述“需要构造什么”，HTTP 客户端、RestClient 与 OpenAiApi 的
 * 具体构造由 infrastructure 实现负责，避免 domain 直接依赖 Web 客户端。</p>
 */
public interface LlmChatModelFactory {

    OpenAiChatModel create(LlmResolvedModel resolvedModel, LlmTimeouts timeouts);
}
