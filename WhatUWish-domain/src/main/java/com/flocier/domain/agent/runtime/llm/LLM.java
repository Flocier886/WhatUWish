package com.flocier.domain.agent.runtime.llm;

import com.flocier.domain.agent.runtime.agent.RunCancellationToken;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskExecutor;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskRequest;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskResponse;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

/**
 * LLM 运行时统一入口：领域化 request/response 调用与工具询问。
 *
 * <p>旧 ChatClient 直连链路已移除，调用方不再需要感知 Spring AI 的 Prompt 组装细节。</p>
 */
@Component
@RequiredArgsConstructor
public class LLM {

    private final LlmExecutor llmExecutor;
    private final ToolAskExecutor toolAskExecutor;

    /** 领域化调用入口。 */
    public LlmResponse call(LlmRequest request) {
        return llmExecutor.call(request, request == null ? null : request.getCancellationToken());
    }

    /** 可取消的领域化调用；取消时中断在途 HTTP，不等待超时。 */
    public LlmResponse call(LlmRequest request, RunCancellationToken cancellationToken) {
        return llmExecutor.call(request, cancellationToken);
    }

    /** 新 LLM 运行时的快捷文本调用入口。 */
    public String callText(LlmRequest request) {
        return call(request).getText();
    }

    public ToolAskResponse toolAsk(ToolAskRequest request) {
        return toolAskExecutor.execute(request,
                request == null ? null : request.getCancellationToken());
    }

    public ToolAskResponse toolAsk(ToolAskRequest request, RunCancellationToken cancellationToken) {
        return toolAskExecutor.execute(request, cancellationToken);
    }
}
