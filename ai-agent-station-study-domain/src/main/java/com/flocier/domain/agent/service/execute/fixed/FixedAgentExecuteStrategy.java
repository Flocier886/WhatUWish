package com.flocier.domain.agent.service.execute.fixed;

import com.alibaba.fastjson.JSON;
import com.flocier.domain.agent.adapter.repository.IAgentRepository;
import com.flocier.domain.agent.model.entity.AutoAgentExecuteResultEntity;
import com.flocier.domain.agent.model.entity.ExecuteCommandEntity;
import com.flocier.domain.agent.model.vo.AiAgentClientFlowConfigVO;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.client.AiClientRuntimeRegistry;
import com.flocier.domain.agent.runtime.llm.LLM;
import com.flocier.domain.agent.runtime.memory.MemoryFacade;
import jakarta.annotation.Resource;
import lombok.extern.slf4j.Slf4j;
import org.springframework.ai.chat.client.ChatClient;
import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyEmitter;

import java.time.LocalDate;
import java.util.List;

/**
 * 工作流域内部的固定链路模板。
 * 该模板保留在 workflow 域内部，不再作为对外调度策略暴露。
 */
@Slf4j
@Service("fixedAgentExecuteStrategy")
public class FixedAgentExecuteStrategy {

    private static final int FIXED_MEMORY_WINDOW_SIZE = 12;
    private static final int FIXED_MEMORY_RECENT_ROUNDS = 6;

    @Resource
    private IAgentRepository repository;
    @Resource
    private AiClientRuntimeRegistry aiClientRuntimeRegistry;
    @Resource
    private LLM llm;
    @Resource
    private MemoryFacade memoryFacade;

    public void execute(ExecuteCommandEntity requestParameter, ResponseBodyEmitter emitter) throws Exception {
        execute(requestParameter, emitter, null);
    }

    public void execute(ExecuteCommandEntity requestParameter, ResponseBodyEmitter emitter, AgentContext agentContext) throws Exception {
        List<AiAgentClientFlowConfigVO> clientFlowConfigList = repository.queryAiClientsByAgentId(requestParameter.getAiAgentId());
        String content = memoryFacade.buildPromptWithMemory(
                requestParameter.getMessage(),
                requestParameter.getSessionId(),
                FIXED_MEMORY_RECENT_ROUNDS
        );

        for (AiAgentClientFlowConfigVO flowConfigVO : clientFlowConfigList) {
            ChatClient chatClient = aiClientRuntimeRegistry.getRequiredChatClient(flowConfigVO.getClientId());
            content = llm.call(
                    chatClient,
                    requestParameter.getMessage() + "，" + content,
                    prompt -> prompt.system(s -> s.param("current_date", LocalDate.now().toString())),
                    requestParameter.getSessionId(),
                    null
            );
            log.info("fixed agent executing, agentId:{}", requestParameter.getAiAgentId());
        }

        if (content != null && !content.trim().isEmpty()) {
            memoryFacade.appendMemory(
                    requestParameter.getSessionId(),
                    requestParameter.getMessage(),
                    content,
                    FIXED_MEMORY_WINDOW_SIZE
            );
            writeResult(agentContext, emitter, AutoAgentExecuteResultEntity.createSummaryResult(content, requestParameter.getSessionId()));
        }

        writeResult(agentContext, emitter, AutoAgentExecuteResultEntity.createCompleteResult(requestParameter.getSessionId()));
    }

    private void writeResult(AgentContext agentContext, ResponseBodyEmitter emitter, AutoAgentExecuteResultEntity result) {
        if (agentContext != null && agentContext.getResultWriter() != null) {
            agentContext.getResultWriter().write(result);
            return;
        }
        sendEmitterResult(emitter, result);
    }

    private void sendEmitterResult(ResponseBodyEmitter emitter, AutoAgentExecuteResultEntity result) {
        if (emitter == null) {
            return;
        }
        try {
            emitter.send("data: " + JSON.toJSONString(result) + "\n\n");
        } catch (Exception e) {
            log.error("send result failed", e);
        }
    }
}
