package com.flocier.domain.agent.ledger.service.replay;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import com.flocier.domain.agent.ledger.model.entity.ToolInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.model.execution.ExecutionToolInvocation;
import com.flocier.domain.agent.ledger.model.execution.ToolLlmAssociation;

import java.time.Instant;
import java.util.List;

/** 回放投影器测试的共用构造器。 */
final class ReplayProjectorTestSupport {

    private ReplayProjectorTestSupport() {
    }

    static ToolInvocationLedgerEntity tool(String toolInvocationId, String runId, String toolCallId,
                                           String toolName, String status, String requestPayloadJson,
                                           String responsePayloadJson) {
        Instant now = Instant.parse("2026-12-01T12:00:00Z");
        return ToolInvocationLedgerEntity.builder()
                .toolInvocationId(toolInvocationId)
                .runId(runId)
                .sessionId("session-1")
                .toolCallId(toolCallId)
                .llmInvocationId("llm-1")
                .dispatchOrder(0)
                .stepNo(1)
                .toolName(toolName)
                .status(status)
                .requestPayloadJson(requestPayloadJson)
                .responsePayloadJson(responsePayloadJson)
                .startedAt(now)
                .finishedAt(now)
                .createdAt(now)
                .updatedAt(now)
                .build();
    }

    static ExecutionToolInvocation view(ToolInvocationLedgerEntity tool) {
        return ExecutionToolInvocation.builder()
                .toolInvocation(tool)
                .association(ToolLlmAssociation.PERSISTED)
                .parentLlmInvocationId("llm-1")
                .artifacts(List.of())
                .build();
    }

    static String response(String resultJson, String observation) {
        JSONObject payload = new JSONObject();
        payload.put("llmObservation", observation);
        payload.put("result", JSON.parse(resultJson));
        return payload.toJSONString();
    }

    static String request(String toolName, String argumentsJson) {
        return "{\"arguments\":" + argumentsJson + "}";
    }
}
