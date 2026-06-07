package com.flocier.domain.agent.service.execute.fixed;

import com.alibaba.fastjson.JSON;
import com.flocier.domain.agent.adapter.repository.IAgentRepository;
import com.flocier.domain.agent.model.entity.AutoAgentExecuteResultEntity;
import com.flocier.domain.agent.model.entity.ExecuteCommandEntity;
import com.flocier.domain.agent.model.vo.AiAgentClientFlowConfigVO;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.client.AiClientRuntimeRegistry;
import com.flocier.domain.agent.service.IExecuteStrategy;
import jakarta.annotation.Resource;
import lombok.extern.slf4j.Slf4j;
import org.springframework.ai.chat.client.ChatClient;
import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyEmitter;

import java.time.LocalDate;
import java.util.List;

@Slf4j
@Service("fixedAgentExecuteStrategy")
public class FixedAgentExecuteStrategy implements IExecuteStrategy {

    public static final String CHAT_MEMORY_CONVERSATION_ID_KEY = "chat_memory_conversation_id";

    @Resource
    private IAgentRepository repository;
    @Resource
    private AiClientRuntimeRegistry aiClientRuntimeRegistry;

    @Override
    public void execute(ExecuteCommandEntity requestParameter, ResponseBodyEmitter emitter) throws Exception {
        execute(requestParameter, emitter, null);
    }

    @Override
    public void execute(ExecuteCommandEntity requestParameter, ResponseBodyEmitter emitter, AgentContext agentContext) throws Exception {
        List<AiAgentClientFlowConfigVO> clientFlowConfigList = repository.queryAiClientsByAgentId(requestParameter.getAiAgentId());
        String content = "";
        for (AiAgentClientFlowConfigVO flowConfigVO : clientFlowConfigList) {
            ChatClient chatClient = aiClientRuntimeRegistry.getRequiredChatClient(flowConfigVO.getClientId());
            content = chatClient.prompt(requestParameter.getMessage() + "，" + content)
                    .system(s -> s.param("current_date", LocalDate.now().toString()))
                    .advisors(a -> a.param(CHAT_MEMORY_CONVERSATION_ID_KEY, requestParameter.getSessionId()))
                    .call()
                    .content();
            log.info("fixed agent executing, agentId:{}", requestParameter.getAiAgentId());
        }

        if (content != null && !content.trim().isEmpty()) {
            sendFinalResult(emitter, content, requestParameter.getSessionId());
            if (agentContext != null && agentContext.getPrinter() != null) {
                agentContext.getPrinter().send("result", content);
            }
        }
        sendCompleteResult(emitter, requestParameter.getSessionId());
    }

    private void sendFinalResult(ResponseBodyEmitter emitter, String content, String sessionId) {
        try {
            AutoAgentExecuteResultEntity result = AutoAgentExecuteResultEntity.createSummaryResult(content, sessionId);
            emitter.send("data: " + JSON.toJSONString(result) + "\n\n");
        } catch (Exception e) {
            log.error("send final result failed", e);
        }
    }

    private void sendCompleteResult(ResponseBodyEmitter emitter, String sessionId) {
        try {
            AutoAgentExecuteResultEntity result = AutoAgentExecuteResultEntity.createCompleteResult(sessionId);
            emitter.send("data: " + JSON.toJSONString(result) + "\n\n");
        } catch (Exception e) {
            log.error("send complete result failed", e);
        }
    }
}
