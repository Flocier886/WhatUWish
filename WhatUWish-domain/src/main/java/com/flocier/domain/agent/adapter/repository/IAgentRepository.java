package com.flocier.domain.agent.adapter.repository;

import com.flocier.domain.agent.model.vo.AiClientToolMcpVO;
import com.flocier.domain.agent.model.vo.AiRagOrderVO;

import java.util.List;

public interface IAgentRepository {

    /** 新 ReAct Runtime 直接使用全部启用的 MCP，不引入 client 绑定。 */
    List<AiClientToolMcpVO> queryEnabledAiClientToolMcpVOList();

    void createTagOrder(AiRagOrderVO aiRagOrderVO);
}
