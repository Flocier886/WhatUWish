package com.flocier.test.domain.tool;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.react.SourceBoundaryPolicy;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.python.PythonToolClient;
import org.junit.Assert;
import org.junit.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.List;
import java.util.Map;

/** KI-SEC-002：Python 工具载荷只在策略置位时携带非敏感来源边界字段。 */
public class PythonToolClientSourceBoundaryTest {

    @Test
    public void inactivePolicyPayloadKeepsExistingShape() {
        PythonToolClient client = new PythonToolClient();
        AgentContext context = AgentContext.builder()
                .requestId("request-python")
                .sessionId("session-python")
                .query("请搜索 Spring Boot 官方文档")
                .task("请搜索 Spring Boot 官方文档")
                .build();
        context.setAttribute("runId", "run-python");
        ToolInvokeRequest request = ToolInvokeRequest.builder()
                .toolName("web_search").toolCallId("call-1").arguments(Map.of("query", "spring"))
                .requestId("request-python").sessionId("session-python").step(1).build();

        Map<String, Object> payload = payload(client, "web_search", request, context);
        Map<String, Object> toolContext = contextMap(payload);

        Assert.assertFalse(toolContext.containsKey("externalSourcePolicy"));
        Assert.assertFalse(toolContext.containsKey("blockedToolNames"));
        Assert.assertEquals("web_search", payload.get("toolName"));
        Assert.assertEquals(Map.of("query", "spring"), payload.get("arguments"));
    }

    @Test
    public void activePolicyPayloadCarriesOnlyNonSensitiveBoundaryFields() {
        PythonToolClient client = new PythonToolClient();
        ReflectionTestUtils.setField(client, "materialBridgeToken", "SECRET_BRIDGE_TOKEN_9c1a");
        AgentContext context = AgentContext.builder()
                .requestId("request-python")
                .sessionId("session-python")
                .query("读取 D:\\JavaStudy\\secret-file-content-marker.txt")
                .task("读取 D:\\JavaStudy\\secret-file-content-marker.txt")
                .build();
        context.setAttribute("runId", "run-python");
        Assert.assertTrue(SourceBoundaryPolicy.evaluate(context));
        ToolInvokeRequest request = ToolInvokeRequest.builder()
                .toolName("web_search").toolCallId("call-1")
                .arguments(Map.of("query", "argument-content-marker"))
                .requestId("request-python").sessionId("session-python").step(1).build();

        Map<String, Object> payload = payload(client, "web_search", request, context);
        Map<String, Object> toolContext = contextMap(payload);

        Assert.assertEquals(SourceBoundaryPolicy.BLOCKED_FOR_LOCAL_FILE,
                toolContext.get("externalSourcePolicy"));
        Assert.assertEquals(List.of("web_search", "web_fetch", "deep_search_tool", "bash",
                        "code_execution", "code_interpreter", "host_cli", "browser", "agent_browser"),
                toolContext.get("blockedToolNames"));
        String serializedContext = String.valueOf(toolContext);
        Assert.assertFalse("载荷不得携带本地文件正文/查询原文",
                serializedContext.contains("secret-file-content-marker"));
        Assert.assertFalse("载荷不得携带工具参数正文",
                serializedContext.contains("argument-content-marker"));
        Assert.assertFalse("载荷不得携带桥接凭据",
                serializedContext.contains("SECRET_BRIDGE_TOKEN_9c1a"));
        Assert.assertFalse(toolContext.containsKey("apiKey"));
        Assert.assertFalse(toolContext.containsKey("authorization"));
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> payload(PythonToolClient client, String toolName,
                                        ToolInvokeRequest request, AgentContext context) {
        return (Map<String, Object>) ReflectionTestUtils.invokeMethod(
                client, "buildPayload", toolName, request, context);
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> contextMap(Map<String, Object> payload) {
        return (Map<String, Object>) payload.get("context");
    }
}
