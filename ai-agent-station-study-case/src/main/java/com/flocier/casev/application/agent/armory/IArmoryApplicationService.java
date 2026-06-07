package com.flocier.casev.application.agent.armory;

import com.flocier.domain.agent.model.vo.AiAgentVO;

import java.util.List;

public interface IArmoryApplicationService {
    void acceptArmoryAgent(String agentId);

    List<AiAgentVO> queryAvailableAgents();
}
