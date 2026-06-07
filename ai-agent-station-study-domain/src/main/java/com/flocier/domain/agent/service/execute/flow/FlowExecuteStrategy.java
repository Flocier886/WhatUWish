package com.flocier.domain.agent.service.execute.flow;

import cn.bugstack.wrench.design.framework.tree.StrategyHandler;
import com.alibaba.fastjson.JSON;
import com.flocier.domain.agent.model.entity.AutoAgentExecuteResultEntity;
import com.flocier.domain.agent.model.entity.ExecuteCommandEntity;
import com.flocier.domain.agent.model.entity.ShortTermMemoryAppendCommandEntity;
import com.flocier.domain.agent.model.entity.ShortTermMemoryQueryCommandEntity;
import com.flocier.domain.agent.model.entity.ShortTermMemoryQueryResultEntity;
import com.flocier.domain.agent.model.entity.ShortTermMemoryRecordEntity;
import com.flocier.domain.agent.service.IExecuteStrategy;
import com.flocier.domain.agent.service.IMemoryService;
import com.flocier.domain.agent.service.execute.flow.step.factory.DefaultFlowAgentExecuteStrategyFactory;
import jakarta.annotation.Resource;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyEmitter;

import java.util.List;

@Slf4j
@Service("flowAgentExecuteStrategy")
public class FlowExecuteStrategy implements IExecuteStrategy {
    private static final int FLOW_MEMORY_WINDOW_SIZE = 12;
    private static final int FLOW_MEMORY_RECENT_ROUNDS = 6;

    @Resource
    private DefaultFlowAgentExecuteStrategyFactory defaultFlowAgentExecuteStrategyFactory;
    @Resource
    private IMemoryService memoryService;

    @Override
    public void execute(ExecuteCommandEntity executeCommandEntity, ResponseBodyEmitter emitter) throws Exception {
        StrategyHandler<ExecuteCommandEntity, DefaultFlowAgentExecuteStrategyFactory.DynamicContext, String> executeHandler
                = defaultFlowAgentExecuteStrategyFactory.armoryStrategyHandler();

        // 创建动态上下文并初始化必要字段
        DefaultFlowAgentExecuteStrategyFactory.DynamicContext dynamicContext = new DefaultFlowAgentExecuteStrategyFactory.DynamicContext();
        dynamicContext.setMaxStep(executeCommandEntity.getMaxStep() != null ? executeCommandEntity.getMaxStep() : 5);
        dynamicContext.setExecutionHistory(new StringBuilder());
        dynamicContext.setCurrentTask(buildTaskWithMemoryContext(executeCommandEntity));
        dynamicContext.setValue("emitter", emitter);

        String apply = executeHandler.apply(executeCommandEntity, dynamicContext);
        log.info("流程执行结果:{}", apply);
        appendShortTermMemory(executeCommandEntity, dynamicContext, apply);

        // 发送完成标识
        try {
            AutoAgentExecuteResultEntity completeResult = AutoAgentExecuteResultEntity.createCompleteResult(executeCommandEntity.getSessionId());
            // 发送SSE格式的数据
            String sseData = "data: " + JSON.toJSONString(completeResult) + "\n\n";
            emitter.send(sseData);
        } catch (Exception e) {
            log.error("发送完成标识失败：{}", e.getMessage(), e);
        }

    }

    private String buildTaskWithMemoryContext(ExecuteCommandEntity executeCommandEntity) {
        String originalTask = executeCommandEntity.getMessage();
        if (!StringUtils.hasText(executeCommandEntity.getSessionId())) {
            return originalTask;
        }
        try {
            ShortTermMemoryQueryResultEntity memoryContext = memoryService.queryShortTermMemory(
                    ShortTermMemoryQueryCommandEntity.builder()
                            .sessionId(executeCommandEntity.getSessionId())
                            .recentRounds(FLOW_MEMORY_RECENT_ROUNDS)
                            .build()
            );
            if (memoryContext == null) {
                return originalTask;
            }
            String memoryPrompt = buildMemoryPrompt(memoryContext);
            if (!StringUtils.hasText(memoryPrompt)) {
                return originalTask;
            }
            return originalTask + "\n\n" + memoryPrompt;
        } catch (Exception e) {
            log.warn("读取Flow短期记忆失败，按无记忆上下文继续执行 sessionId:{} err:{}",
                    executeCommandEntity.getSessionId(), e.getMessage());
            return originalTask;
        }
    }

    private String buildMemoryPrompt(ShortTermMemoryQueryResultEntity memoryContext) {
        StringBuilder prompt = new StringBuilder();
        if (StringUtils.hasText(memoryContext.getSummary())) {
            prompt.append("【历史记忆摘要】\n")
                    .append(memoryContext.getSummary().trim())
                    .append("\n");
        }
        List<ShortTermMemoryRecordEntity> recentRecords = memoryContext.getRecentRecords();
        if (recentRecords != null && !recentRecords.isEmpty()) {
            prompt.append("【最近对话记录】\n");
            for (ShortTermMemoryRecordEntity record : recentRecords) {
                prompt.append("- Q: ").append(record.getUserQuestion()).append("\n")
                        .append("  A: ").append(record.getFinalAnswer()).append("\n");
            }
        }
        if (prompt.isEmpty()) {
            return "";
        }
        return "以下内容为会话记忆，请在回答时按需参考：\n" + prompt;
    }

    private void appendShortTermMemory(ExecuteCommandEntity executeCommandEntity,
                                       DefaultFlowAgentExecuteStrategyFactory.DynamicContext dynamicContext,
                                       String fallbackAnswer) {
        if (!StringUtils.hasText(executeCommandEntity.getSessionId()) || !StringUtils.hasText(executeCommandEntity.getMessage())) {
            return;
        }
        String finalAnswer = dynamicContext.getValue("finalSummary");
        if (!StringUtils.hasText(finalAnswer)) {
            finalAnswer = fallbackAnswer;
        }
        if (!StringUtils.hasText(finalAnswer)) {
            return;
        }
        try {
            memoryService.appendShortTermMemory(ShortTermMemoryAppendCommandEntity.builder()
                    .sessionId(executeCommandEntity.getSessionId())
                    .userQuestion(executeCommandEntity.getMessage())
                    .finalAnswer(finalAnswer)
                    .windowSize(FLOW_MEMORY_WINDOW_SIZE)
                    .build());
        } catch (Exception e) {
            log.warn("写入Flow短期记忆失败，不影响主流程 sessionId:{} err:{}",
                    executeCommandEntity.getSessionId(), e.getMessage());
        }
    }
}
