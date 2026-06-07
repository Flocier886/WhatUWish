package com.flocier.domain.agent.service.execute.auto;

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
import com.flocier.domain.agent.service.execute.auto.step.factory.DefaultAutoAgentExecuteStrategyFactory;
import jakarta.annotation.Resource;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyEmitter;

import java.util.List;

@Service("autoAgentExecuteStrategy")
@Slf4j
public class AutoAgentExecuteStrategy implements IExecuteStrategy {
    private static final int AUTO_MEMORY_WINDOW_SIZE = 12;
    private static final int AUTO_MEMORY_RECENT_ROUNDS = 6;

    @Resource
    private DefaultAutoAgentExecuteStrategyFactory defaultAutoAgentExecuteStrategyFactory;
    @Resource
    private IMemoryService memoryService;

    @Override
    public void execute(ExecuteCommandEntity requestParameter, ResponseBodyEmitter emitter) throws Exception {
        StrategyHandler<ExecuteCommandEntity, DefaultAutoAgentExecuteStrategyFactory.DynamicContext, String> executeHandler = defaultAutoAgentExecuteStrategyFactory.armoryStrategyHandler();
        //创建动态上下文中必要字段
        DefaultAutoAgentExecuteStrategyFactory.DynamicContext dynamicContext = new DefaultAutoAgentExecuteStrategyFactory.DynamicContext();
        dynamicContext.setMaxStep(requestParameter.getMaxStep() != null ? requestParameter.getMaxStep() : 3);
        dynamicContext.setExecutionHistory(new StringBuilder());
        dynamicContext.setCurrentTask(buildTaskWithMemoryContext(requestParameter));
        dynamicContext.setValue("emitter", emitter);

        String apply=executeHandler.apply(requestParameter,dynamicContext);
        log.info("测试结果: {}",apply);
        appendShortTermMemory(requestParameter, dynamicContext, apply);
        // 发送完成标识
        try {
            AutoAgentExecuteResultEntity completeResult = AutoAgentExecuteResultEntity.createCompleteResult(requestParameter.getSessionId());
            // 发送SSE格式的数据
            String sseData = "data: " + JSON.toJSONString(completeResult) + "\n\n";
            emitter.send(sseData);
        } catch (Exception e) {
            log.error("发送完成标识失败：{}", e.getMessage(), e);
        }


    }

    private String buildTaskWithMemoryContext(ExecuteCommandEntity requestParameter) {
        String originalTask = requestParameter.getMessage();
        if (!StringUtils.hasText(requestParameter.getSessionId())) {
            return originalTask;
        }
        try {
            ShortTermMemoryQueryResultEntity memoryContext = memoryService.queryShortTermMemory(
                    ShortTermMemoryQueryCommandEntity.builder()
                            .sessionId(requestParameter.getSessionId())
                            .recentRounds(AUTO_MEMORY_RECENT_ROUNDS)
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
            log.warn("读取短期记忆失败，按无记忆上下文继续执行 sessionId:{} err:{}",
                    requestParameter.getSessionId(), e.getMessage());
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

    private void appendShortTermMemory(ExecuteCommandEntity requestParameter,
                                       DefaultAutoAgentExecuteStrategyFactory.DynamicContext dynamicContext,
                                       String fallbackAnswer) {
        if (!StringUtils.hasText(requestParameter.getSessionId()) || !StringUtils.hasText(requestParameter.getMessage())) {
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
                    .sessionId(requestParameter.getSessionId())
                    .userQuestion(requestParameter.getMessage())
                    .finalAnswer(finalAnswer)
                    .windowSize(AUTO_MEMORY_WINDOW_SIZE)
                    .build());
        } catch (Exception e) {
            log.warn("写入短期记忆失败，不影响主流程 sessionId:{} err:{}",
                    requestParameter.getSessionId(), e.getMessage());
        }
    }
}
