package com.flocier.casev.application.agent.armory;

import com.flocier.domain.agent.model.vo.AiAgentVO;
import com.flocier.domain.agent.service.IArmoryService;
import jakarta.annotation.Resource;
import org.springframework.stereotype.Service;

import java.util.List;

@Service
public class AgentArmoryApplicationService implements IArmoryApplicationService {

    @Resource
    private IArmoryService armoryService;

    @Override
    public void acceptArmoryAgent(String agentId) {
        armoryService.acceptArmoryAgent(agentId);
    }

    @Override
    public List<AiAgentVO> queryAvailableAgents() {
        return armoryService.queryAvailableAgents();
    }
}
