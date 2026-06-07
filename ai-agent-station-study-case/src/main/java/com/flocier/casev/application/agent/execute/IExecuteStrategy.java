package com.flocier.casev.application.agent.execute;

import com.flocier.casev.application.agent.stream.AgentSessionStream;

public interface IExecuteStrategy {

    void execute(AgentExecuteCommand request, AgentSessionStream stream) throws Exception;
}
