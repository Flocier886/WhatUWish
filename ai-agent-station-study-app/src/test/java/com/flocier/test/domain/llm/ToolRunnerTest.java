package com.flocier.test.domain.llm;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.BaseTool;
import com.flocier.domain.agent.runtime.agent.tool.DefaultToolRunner;
import com.flocier.domain.agent.runtime.agent.tool.ToolCollection;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.ToolResultPayload;
import com.flocier.domain.agent.runtime.agent.tool.impl.McpToolAdapter;
import com.flocier.domain.agent.runtime.agent.tool.impl.PythonToolAdapter;
import com.flocier.domain.agent.runtime.agent.tool.impl.PythonToolClient;
import com.flocier.domain.agent.runtime.agent.tool.impl.PythonToolResponseEntity;
import com.flocier.domain.agent.runtime.agent.tool.impl.SkillExecuteTool;
import com.flocier.domain.agent.runtime.skill.SkillExecutionResult;
import com.flocier.domain.agent.runtime.skill.SkillExecutor;
import org.junit.Assert;
import org.junit.Test;
import org.mockito.Mockito;

import java.util.List;
import java.util.Map;

public class ToolRunnerTest {

    private final DefaultToolRunner toolRunner = new DefaultToolRunner();

    @Test
    public void shouldExecuteJavaToolAndUseToolOwnedObservation() {
        ToolCollection toolCollection = new ToolCollection(List.of(new CustomJavaTool()));

        ToolExecutionResult result = toolRunner.run(
                toolCollection,
                ToolInvokeRequest.builder()
                        .toolName("custom_java_tool")
                        .toolCallId("call-1")
                        .arguments(Map.of("message", "hello"))
                        .build(),
                AgentContext.builder().requestId("req-1").build()
        );

        Assert.assertTrue(result.isSuccess());
        Assert.assertEquals("success", result.getStatus());
        Assert.assertEquals("custom_java_tool", result.getToolName());
        Assert.assertEquals("call-1", result.getToolCallId());
        Assert.assertEquals("java", result.getSourceType());
        Assert.assertEquals("hello", result.getArguments().get("message"));
        Assert.assertEquals("已完成自定义 Java 工具处理，可继续基于结果推进。", result.getLlmObservation());
        Assert.assertNotNull(result.getStructuredOutput());
        Assert.assertEquals(1, result.getLedgerFacts().size());
        Assert.assertNotNull(result.getStartedAt());
        Assert.assertNotNull(result.getFinishedAt());
        Assert.assertNotNull(result.getDurationMs());
    }

    @Test
    public void shouldReturnInfrastructureFailureWhenToolMissing() {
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
        Assert.assertTrue(result.getLlmObservation().contains("未找到工具"));
        Assert.assertFalse(result.getLedgerFacts().isEmpty());
    }

    @Test
    public void shouldMapPythonFailureIntoToolOwnedObservation() {
        PythonToolClient pythonToolClient = Mockito.mock(PythonToolClient.class);
        PythonToolResponseEntity pythonResponse = new PythonToolResponseEntity();
        pythonResponse.setSuccess(false);
        pythonResponse.setStatus("failed");
        pythonResponse.setErrorCode("file_not_found");
        pythonResponse.setErrorMessage("File not found: README2.md");
        pythonResponse.setLlmObservation("文件读取失败：目标文件不存在。建议先调用 directory_list 或 file_search 确认真实路径。");
        pythonResponse.setLedgerFacts(List.of(Map.of(
                "factType", "file_read_failed",
                "failureType", "not_found"
        )));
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
                        "read file from workspace",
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
                        .toolCallId("call-py-fail")
                        .arguments(Map.of("path", "README2.md"))
                        .build(),
                AgentContext.builder().build()
        );

        Assert.assertEquals("python", pythonResult.getSourceType());
        Assert.assertFalse(pythonResult.isSuccess());
        Assert.assertEquals("failed", pythonResult.getStatus());
        Assert.assertEquals("file_not_found", pythonResult.getErrorCode());
        Assert.assertTrue(pythonResult.getLlmObservation().contains("directory_list"));
        Assert.assertTrue(pythonResult.getLlmObservation().contains("file_search"));
        Assert.assertEquals(1, pythonResult.getLedgerFacts().size());
        Assert.assertEquals("not_found", pythonResult.getLedgerFacts().get(0).get("failureType"));
    }

    @Test
    public void shouldKeepPythonPartialSuccessDeclaredByTool() {
        PythonToolClient pythonToolClient = Mockito.mock(PythonToolClient.class);
        PythonToolResponseEntity pythonResponse = new PythonToolResponseEntity();
        pythonResponse.setSuccess(true);
        pythonResponse.setStatus("partial_success");
        pythonResponse.setOutput("No matches found");
        pythonResponse.setLlmObservation("搜索已执行完成，但没有找到目标内容。建议调整关键词或先查看目录结构。");
        pythonResponse.setStructured(Map.of("matches", List.of()));
        pythonResponse.setLedgerFacts(List.of(Map.of(
                "factType", "file_search_empty",
                "matchCount", 0
        )));
        Mockito.when(pythonToolClient.execute(
                Mockito.anyString(),
                Mockito.anyString(),
                Mockito.anyString(),
                Mockito.any(ToolInvokeRequest.class),
                Mockito.any(AgentContext.class)
        )).thenReturn(pythonResponse);

        ToolCollection pythonTools = new ToolCollection(List.of(
                new PythonToolAdapter(
                        "file_search",
                        "search file content",
                        Map.of("type", "object"),
                        "http://localhost:18081",
                        "/api/v1/tools/execute",
                        pythonToolClient
                )
        ));
        ToolExecutionResult pythonResult = toolRunner.run(
                pythonTools,
                ToolInvokeRequest.builder()
                        .toolName("file_search")
                        .toolCallId("call-py-empty")
                        .arguments(Map.of("query", "ledger", "path", "docs"))
                        .build(),
                AgentContext.builder().build()
        );

        Assert.assertTrue(pythonResult.isSuccess());
        Assert.assertEquals("partial_success", pythonResult.getStatus());
        Assert.assertTrue(pythonResult.getLlmObservation().contains("调整关键词"));
        Assert.assertEquals(1, pythonResult.getLedgerFacts().size());
    }

    @Test
    public void shouldPreserveSourceTypeForPythonAndMcpPlaceholders() {
        PythonToolClient pythonToolClient = Mockito.mock(PythonToolClient.class);
        PythonToolResponseEntity pythonResponse = new PythonToolResponseEntity();
        pythonResponse.setSuccess(true);
        pythonResponse.setStatus("success");
        pythonResponse.setOutput("file content");
        pythonResponse.setLlmObservation("已读取文件内容。");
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
                        "read file from workspace",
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
        Assert.assertEquals("success", mcpResult.getStatus());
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
                .finalAnswer("Skill execution finished")
                .llmObservation("Skill 已执行完成，可继续返回最终结果。")
                .skillResultSummary("Skill execution finished")
                .ledgerFacts(List.of(Map.of("factType", "skill_execution")))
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
        Assert.assertEquals("Skill 已执行完成，可继续返回最终结果。", result.getLlmObservation());
        Assert.assertEquals(1, result.getLedgerFacts().size());
    }

    private static class CustomJavaTool implements BaseTool {

        @Override
        public String name() {
            return "custom_java_tool";
        }

        @Override
        public String description() {
            return "custom java tool";
        }

        @Override
        public Object params() {
            return Map.of("type", "object");
        }

        @Override
        public Object execute(Object input, AgentContext context) {
            return ToolResultPayload.builder()
                    .success(true)
                    .status("success")
                    .toolResult("custom java tool result")
                    .llmObservation("已完成自定义 Java 工具处理，可继续基于结果推进。")
                    .structuredOutput(Map.of("done", true))
                    .ledgerFacts(List.of(Map.of("factType", "custom_java_tool_done")))
                    .rawPayload(Map.of("raw", true))
                    .build();
        }
    }
}
