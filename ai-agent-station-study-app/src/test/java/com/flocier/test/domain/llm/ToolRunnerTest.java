package com.flocier.test.domain.llm;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.DefaultToolRunner;
import com.flocier.domain.agent.runtime.agent.tool.ToolCollection;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.impl.EchoTool;
import com.flocier.domain.agent.runtime.agent.tool.impl.McpToolAdapter;
import com.flocier.domain.agent.runtime.agent.tool.impl.PythonToolAdapter;
import org.junit.Assert;
import org.junit.Test;

import java.util.List;
import java.util.Map;

public class ToolRunnerTest {

    private final DefaultToolRunner toolRunner = new DefaultToolRunner();

    @Test
    public void shouldExecuteJavaToolAndBuildExecutionFact() {
        ToolCollection toolCollection = new ToolCollection(List.of(
                new EchoTool("echo_tool", "回显", Map.of("type", "object"))
        ));

        ToolExecutionResult result = toolRunner.run(
                toolCollection,
                ToolInvokeRequest.builder()
                        .toolName("echo_tool")
                        .toolCallId("call-1")
                        .arguments(Map.of("message", "hello"))
                        .build(),
                AgentContext.builder().requestId("req-1").build()
        );

        Assert.assertTrue(result.isSuccess());
        Assert.assertEquals("success", result.getStatus());
        Assert.assertEquals("echo_tool", result.getToolName());
        Assert.assertEquals("call-1", result.getToolCallId());
        Assert.assertEquals("java", result.getSourceType());
        Assert.assertEquals("hello", result.getArguments().get("message"));
        Assert.assertNotNull(result.getOutputText());
        Assert.assertNotNull(result.getStartedAt());
        Assert.assertNotNull(result.getFinishedAt());
        Assert.assertNotNull(result.getDurationMs());
    }

    @Test
    public void shouldReturnFailureWhenToolMissing() {
        ToolExecutionResult result = toolRunner.run(
                new ToolCollection(List.of()),
                ToolInvokeRequest.builder()
                        .toolName("missing_tool")
                        .toolCallId("call-2")
                        .build(),
                AgentContext.builder().build()
        );

        Assert.assertFalse(result.isSuccess());
        Assert.assertEquals("failed", result.getStatus());
        Assert.assertEquals("tool_not_found", result.getErrorCode());
    }

    @Test
    public void shouldPreserveSourceTypeForPythonAndMcpPlaceholders() {
        ToolCollection pythonTools = new ToolCollection(List.of(
                new PythonToolAdapter("python_echo_tool", "python", Map.of(), "svc", "/echo")
        ));
        ToolExecutionResult pythonResult = toolRunner.run(
                pythonTools,
                ToolInvokeRequest.builder().toolName("python_echo_tool").toolCallId("call-py").build(),
                AgentContext.builder().build()
        );
        Assert.assertEquals("python", pythonResult.getSourceType());

        ToolCollection mcpTools = new ToolCollection(List.of(
                new McpToolAdapter("mcp_echo_tool", "mcp", Map.of(), "mcp-key", key -> Map.of("key", key))
        ));
        ToolExecutionResult mcpResult = toolRunner.run(
                mcpTools,
                ToolInvokeRequest.builder().toolName("mcp_echo_tool").toolCallId("call-mcp").build(),
                AgentContext.builder().build()
        );
        Assert.assertEquals("mcp", mcpResult.getSourceType());
    }
}
