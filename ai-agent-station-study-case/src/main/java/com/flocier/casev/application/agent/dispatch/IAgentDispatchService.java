package com.flocier.casev.application.agent.dispatch;

import com.flocier.casev.application.agent.execute.AgentExecuteCommand;
import com.flocier.casev.application.agent.stream.AgentSessionStream;

public interface IAgentDispatchService {

    void dispatch(AgentExecuteCommand request, AgentSessionStream stream) throws Exception;
}
