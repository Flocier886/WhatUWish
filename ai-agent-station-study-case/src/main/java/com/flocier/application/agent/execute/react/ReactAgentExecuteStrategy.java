package com.flocier.application.agent.execute.react;

import com.flocier.application.agent.execute.AgentExecuteCommand;
import com.flocier.application.agent.execute.IExecuteStrategy;
import com.flocier.application.agent.stream.AgentSessionStream;
import com.flocier.domain.agent.model.entity.ExecuteCommandEntity;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.printer.Printer;
import com.flocier.domain.agent.runtime.stream.AgentResultWriter;
import com.flocier.domain.agent.service.execute.react.ReactAgentWorkflowExecuteStrategy;
import jakarta.annotation.Resource;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

@Slf4j
@Service("reactAgentExecuteStrategy")
public class ReactAgentExecuteStrategy implements IExecuteStrategy {

    @Resource
    private ReactAgentWorkflowExecuteStrategy reactAgentWorkflowExecuteStrategy;

    @Override
    public void execute(AgentExecuteCommand request, AgentSessionStream stream) throws Exception {
        Printer printer = new com.flocier.application.agent.stream.AgentSessionPrinter(stream);
        AgentContext agentContext = AgentContext.builder()
                .requestId(request.getSessionId())
                .sessionId(request.getSessionId())
                .query(request.getMessage())
                .task(request.getMessage())
                .maxStep(request.getMaxStep())
                .printer(printer)
                .resultWriter(new StreamAgentResultWriter(stream))
                .build();

        ExecuteCommandEntity commandEntity = ExecuteCommandEntity.builder()
                .aiAgentId(request.getAiAgentId())
                .message(request.getMessage())
                .sessionId(request.getSessionId())
                .maxStep(request.getMaxStep())
                .build();

        reactAgentWorkflowExecuteStrategy.execute(commandEntity, agentContext);
    }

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
