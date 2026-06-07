package com.flocier.casev.application.agent.execute.workflow;

import com.alibaba.fastjson.JSON;
import com.flocier.casev.application.agent.execute.AgentExecuteCommand;
import com.flocier.casev.application.agent.execute.IExecuteStrategy;
import com.flocier.casev.application.agent.stream.AgentSessionPrinter;
import com.flocier.casev.application.agent.stream.AgentSessionStream;
import com.flocier.domain.agent.model.entity.AutoAgentExecuteResultEntity;
import com.flocier.domain.agent.model.entity.ExecuteCommandEntity;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.printer.Printer;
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
                .build();
        printer.send("status", "workflow started");

        ExecuteCommandEntity commandEntity = ExecuteCommandEntity.builder()
                .aiAgentId(request.getAiAgentId())
                .message(request.getMessage())
                .sessionId(request.getSessionId())
                .maxStep(request.getMaxStep())
                .build();

        AgentStreamBridge bridge = new AgentStreamBridge(stream);
        String legacyStrategy = request.getLegacyStrategy();
        if ("flowAgentExecuteStrategy".equals(legacyStrategy)) {
            flowExecuteStrategy.execute(commandEntity, bridge, agentContext);
        } else if ("fixedAgentExecuteStrategy".equals(legacyStrategy)) {
            fixedAgentExecuteStrategy.execute(commandEntity, bridge, agentContext);
        } else {
            autoAgentExecuteStrategy.execute(commandEntity, bridge, agentContext);
        }

        stream.send("complete", AutoAgentExecuteResultEntity.createCompleteResult(request.getSessionId()));
    }

    private static class AgentStreamBridge extends org.springframework.web.servlet.mvc.method.annotation.ResponseBodyEmitter {
        private final AgentSessionStream stream;

        private AgentStreamBridge(AgentSessionStream stream) {
            super(Long.MAX_VALUE);
            this.stream = stream;
        }

        @Override
        public synchronized void send(Object object) throws java.io.IOException {
            try {
                if (object instanceof String str && str.startsWith("data: ")) {
                    String payload = str.substring("data: ".length()).trim();
                    if (payload.endsWith("\n\n")) {
                        payload = payload.substring(0, payload.length() - 2);
                    }
                    stream.send("message", JSON.parse(payload));
                    return;
                }
                stream.send("message", object);
            } catch (Exception e) {
                throw new java.io.IOException(e);
            }
        }
    }
}
