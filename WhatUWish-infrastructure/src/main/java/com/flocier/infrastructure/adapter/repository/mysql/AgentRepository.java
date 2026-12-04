package com.flocier.infrastructure.adapter.repository.mysql;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.flocier.domain.agent.adapter.repository.IAgentRepository;
import com.flocier.domain.agent.runtime.agent.tool.mcp.model.AiClientToolMcpVO;
import com.flocier.domain.agent.rag.model.AiRagOrderVO;
import com.flocier.infrastructure.dao.IAiClientRagOrderDao;
import com.flocier.infrastructure.dao.IAiClientToolMcpDao;
import com.flocier.infrastructure.dao.po.AiClientRagOrder;
import com.flocier.infrastructure.dao.po.AiClientToolMcp;
import jakarta.annotation.Resource;
import lombok.extern.slf4j.Slf4j;
import org.apache.commons.lang3.RandomStringUtils;
import org.apache.commons.lang3.StringUtils;
import org.springframework.stereotype.Repository;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

@Slf4j
@Repository
public class AgentRepository implements IAgentRepository {

    @Resource
    private IAiClientRagOrderDao aiClientRagOrderDao;

    @Resource
    private IAiClientToolMcpDao aiClientToolMcpDao;

    @Override
    public List<AiClientToolMcpVO> queryEnabledAiClientToolMcpVOList() {
        List<AiClientToolMcp> enabled = aiClientToolMcpDao.queryEnabledMcps();
        if (enabled == null || enabled.isEmpty()) {
            return List.of();
        }
        List<AiClientToolMcpVO> result = new ArrayList<>();
        for (AiClientToolMcp item : enabled) {
            if (item == null || StringUtils.isBlank(item.getMcpId())) {
                continue;
            }
            try {
                result.add(toMcpVO(item));
            } catch (Exception exception) {
                log.error("解析启用 MCP 配置失败: mcpId={}, transportType={}, errorType={}",
                        item.getMcpId(), item.getTransportType(), exception.getClass().getSimpleName());
            }
        }
        return List.copyOf(result);
    }

    private AiClientToolMcpVO toMcpVO(AiClientToolMcp item) throws Exception {
        AiClientToolMcpVO result = AiClientToolMcpVO.builder()
                .mcpId(item.getMcpId())
                .mcpName(item.getMcpName())
                .transportType(item.getTransportType())
                .transportConfig(item.getTransportConfig())
                .requestTimeout(item.getRequestTimeout())
                .build();
        String transportType = item.getTransportType();
        String transportConfig = item.getTransportConfig();
        if ("sse".equalsIgnoreCase(transportType)) {
            result.setTransportConfigSse(new ObjectMapper().readValue(
                    transportConfig, AiClientToolMcpVO.TransportConfigSse.class));
        } else if ("stdio".equalsIgnoreCase(transportType)) {
            Map<String, AiClientToolMcpVO.TransportConfigStdio.Stdio> stdio = JSON.parseObject(
                    transportConfig, new TypeReference<>() { });
            AiClientToolMcpVO.TransportConfigStdio config = new AiClientToolMcpVO.TransportConfigStdio();
            config.setStdio(stdio);
            result.setTransportConfigStdio(config);
        } else if ("streamableHttp".equalsIgnoreCase(transportType)
                || "streamable_http".equalsIgnoreCase(transportType)) {
            result.setTransportConfigStreamableHttp(new ObjectMapper().readValue(
                    transportConfig, AiClientToolMcpVO.TransportConfigStreamableHttp.class));
        } else {
            throw new IllegalArgumentException("不支持的 MCP transportType: " + transportType);
        }
        return result;
    }

    @Override
    public void createTagOrder(AiRagOrderVO aiRagOrderVO) {
        AiClientRagOrder aiRagOrder = new AiClientRagOrder();
        aiRagOrder.setRagName(aiRagOrderVO.getRagName());
        aiRagOrder.setKnowledgeTag(aiRagOrderVO.getKnowledgeTag());
        aiRagOrder.setRagId(RandomStringUtils.randomNumeric(5));
        aiRagOrder.setStatus(1);
        aiClientRagOrderDao.insert(aiRagOrder);
    }
}
