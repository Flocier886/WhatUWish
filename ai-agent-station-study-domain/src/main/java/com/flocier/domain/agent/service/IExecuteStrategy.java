package com.flocier.domain.agent.service;

import com.flocier.domain.agent.model.entity.ExecuteCommandEntity;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyEmitter;

public interface IExecuteStrategy {

    void execute(ExecuteCommandEntity requestParameter, ResponseBodyEmitter emitter)throws Exception;

    default void execute(ExecuteCommandEntity requestParameter, ResponseBodyEmitter emitter, AgentContext agentContext) throws Exception {
        execute(requestParameter, emitter);
    }
}
