package com.flocier.test.domain.llm;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.DefaultToolRunner;
import com.flocier.domain.agent.runtime.agent.tool.ToolCollection;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.impl.EchoTool;
import com.flocier.domain.agent.runtime.agent.tool.impl.McpToolAdapter;
import com.flocier.domain.agent.runtime.agent.tool.impl.PythonToolAdapter;
import com.flocier.domain.agent.runtime.agent.tool.impl.PythonToolClient;
import com.flocier.domain.agent.runtime.agent.tool.impl.PythonToolResponseEntity;
import com.flocier.domain.agent.runtime.agent.tool.impl.SkillExecuteTool;
import com.flocier.domain.agent.runtime.skill.SkillExecutor;
import com.flocier.domain.agent.runtime.skill.SkillExecutionResult;
import org.junit.Assert;
import org.junit.Test;
import org.mockito.Mockito;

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
        PythonToolClient pythonToolClient = Mockito.mock(PythonToolClient.class);
        PythonToolResponseEntity pythonResponse = new PythonToolResponseEntity();
        pythonResponse.setSuccess(true);
        pythonResponse.setOutput("file content");
        Mockito.when(pythonToolClient.execute(
                Mockito.anyString(),
                Mockito.anyString(),
                Mockito.anyString(),
                Mockito.any(ToolInvokeRequest.class),
                Mockito.any(AgentContext.class)
        )).thenReturn(pythonResponse);

        ToolCollection pythonTools = new ToolCollection(List.of(
                new PythonToolAdapter(
                        "file_read",
                        "读取工作区文件",
                        Map.of("type", "object"),
                        "http://localhost:18081",
                        "/api/v1/tools/execute",
                        pythonToolClient
                )
        ));
        ToolExecutionResult pythonResult = toolRunner.run(
                pythonTools,
                ToolInvokeRequest.builder()
                        .toolName("file_read")
                        .toolCallId("call-py")
                        .arguments(Map.of("path", "README.md"))
                        .build(),
                AgentContext.builder().build()
        );
        Assert.assertEquals("python", pythonResult.getSourceType());
        Assert.assertTrue(pythonResult.isSuccess());

        ToolCollection mcpTools = new ToolCollection(List.of(
                new McpToolAdapter("mcp_echo_tool", "mcp", Map.of(), "mcp-key", key -> Map.of("key", key))
        ));
        ToolExecutionResult mcpResult = toolRunner.run(
                mcpTools,
                ToolInvokeRequest.builder()
                        .toolName("mcp_echo_tool")
                        .toolCallId("call-mcp")
                        .build(),
                AgentContext.builder().build()
        );
        Assert.assertEquals("mcp", mcpResult.getSourceType());
    }

    @Test
    public void shouldProjectSkillPayloadIntoExecutionResult() {
        SkillExecutor skillExecutor = Mockito.mock(SkillExecutor.class);
        Mockito.when(skillExecutor.execute(
                Mockito.anyString(),
                Mockito.anyMap(),
                Mockito.any(AgentContext.class),
                Mockito.anyString()
        )).thenReturn(SkillExecutionResult.builder()
                .success(true)
                .status("success")
                .skillName("workspace-readme-summarizer")
                .skillExecutionId("skill-exec-1")
                .finalAnswer("已完成 skill 执行")
                .skillResultSummary("已完成 skill 执行")
                .artifactRefs(List.of("artifacts/readme-summary.txt"))
                .usedTools(List.of("file_read"))
                .build());
        SkillExecuteTool skillExecuteTool = new SkillExecuteTool(
                "skill_execute_tool",
                "skill",
                Map.of("type", "object"),
                skillExecutor
        );
        ToolExecutionResult result = toolRunner.run(
                new ToolCollection(List.of(skillExecuteTool)),
                ToolInvokeRequest.builder()
                        .toolName("skill_execute_tool")
                        .toolCallId("skill-call-1")
                        .arguments(Map.of("skill_name", "workspace-readme-summarizer"))
                        .build(),
                AgentContext.builder().build()
        );
        Assert.assertEquals("skill", result.getSourceType());
        Assert.assertEquals("workspace-readme-summarizer", result.getAttributes().get("skillName"));
        Assert.assertEquals(1, result.getArtifactRefs().size());
    }
}
