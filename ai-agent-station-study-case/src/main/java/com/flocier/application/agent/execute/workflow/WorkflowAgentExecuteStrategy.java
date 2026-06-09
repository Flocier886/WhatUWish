package com.flocier.application.agent.execute.workflow;

import com.flocier.application.agent.execute.AgentExecuteCommand;
import com.flocier.application.agent.execute.IExecuteStrategy;
import com.flocier.application.agent.stream.AgentSessionPrinter;
import com.flocier.application.agent.stream.AgentSessionStream;
import com.flocier.domain.agent.model.entity.ExecuteCommandEntity;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.printer.Printer;
import com.flocier.domain.agent.runtime.stream.AgentResultWriter;
import com.flocier.domain.agent.service.execute.auto.AutoAgentExecuteStrategy;
import com.flocier.domain.agent.service.execute.fixed.FixedAgentExecuteStrategy;
import com.flocier.domain.agent.service.execute.flow.FlowExecuteStrategy;
import jakarta.annotation.Resource;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

@Slf4j
@Service("workflowAgentExecuteStrategy")
public class WorkflowAgentExecuteStrategy implements IExecuteStrategy {

    @Resource
    private AutoAgentExecuteStrategy autoAgentExecuteStrategy;
    @Resource
    private FlowExecuteStrategy flowExecuteStrategy;
    @Resource
    private FixedAgentExecuteStrategy fixedAgentExecuteStrategy;

    @Override
    public void execute(AgentExecuteCommand request, AgentSessionStream stream) throws Exception {
        Printer printer = new AgentSessionPrinter(stream);
        AgentContext agentContext = AgentContext.builder()
                .requestId(request.getSessionId())
                .sessionId(request.getSessionId())
                .query(request.getMessage())
                .task(request.getMessage())
                .maxStep(request.getMaxStep())
                .printer(printer)
                .resultWriter(new StreamAgentResultWriter(stream))
                .build();
        printer.send("status", "workflow started");

        ExecuteCommandEntity commandEntity = ExecuteCommandEntity.builder()
                .aiAgentId(request.getAiAgentId())
                .message(request.getMessage())
                .sessionId(request.getSessionId())
                .maxStep(request.getMaxStep())
                .build();

        String legacyStrategy = request.getLegacyStrategy();
        if ("flowAgentExecuteStrategy".equals(legacyStrategy)) {
            flowExecuteStrategy.execute(commandEntity, null, agentContext);
        } else if ("fixedAgentExecuteStrategy".equals(legacyStrategy)) {
            fixedAgentExecuteStrategy.execute(commandEntity, null, agentContext);
        } else {
            autoAgentExecuteStrategy.execute(commandEntity, null, agentContext);
        }
    }

    /**
     * 工作流结果写出适配器。
     * domain runtime 应通过这个适配器输出结果，而不是直接依赖 SSE 协议细节。
     */
    private static class StreamAgentResultWriter implements AgentResultWriter {
        private final AgentSessionStream stream;

        private StreamAgentResultWriter(AgentSessionStream stream) {
            this.stream = stream;
        }

        @Override
        public void write(Object object) {
            try {
                stream.send("message", object);
            } catch (Exception e) {
                throw new RuntimeException(e);
            }
        }
    }
}
