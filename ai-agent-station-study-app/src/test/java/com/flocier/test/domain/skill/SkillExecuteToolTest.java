package com.flocier.test.domain.skill;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.DefaultToolRunner;
import com.flocier.domain.agent.runtime.agent.tool.ToolCollection;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.impl.SkillExecuteTool;
import com.flocier.domain.agent.runtime.llm.LLM;
import com.flocier.domain.agent.runtime.llm.message.ToolCall;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskRequest;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskResponse;
import com.flocier.domain.agent.runtime.skill.DefaultSkillParser;
import com.flocier.domain.agent.runtime.skill.DefaultSkillRegistry;
import com.flocier.domain.agent.runtime.skill.SkillExecutionResult;
import com.flocier.domain.agent.runtime.skill.SkillExecutor;
import com.flocier.domain.agent.runtime.skill.SkillMarkdownParser;
import com.flocier.domain.agent.runtime.skill.SkillPathGuard;
import com.flocier.domain.agent.runtime.skill.SkillRuntimeOptions;
import com.flocier.domain.agent.runtime.skill.SkillYamlParser;
import org.junit.Assert;
import org.junit.Test;
import org.mockito.Mockito;

import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.List;
import java.util.Map;

public class SkillExecuteToolTest {

    @Test
    public void shouldExecuteSkillThroughAllowedToolSet() {
        SkillRuntimeOptions options = SkillRuntimeOptions.builder()
                .enabled(true)
                .directories(List.of(resolveSkillRoot().toString()))
                .reactEnabled(true)
                .workflowEnabled(false)
                .maxReadChars(16000)
                .maxListEntries(20)
                .maxSearchMatches(20)
                .maxExecutionSteps(3)
                .defaultScriptTimeoutSeconds(30)
                .build();
        DefaultSkillRegistry registry = new DefaultSkillRegistry(
                options,
                new DefaultSkillParser(new SkillYamlParser(), new SkillMarkdownParser()),
                new SkillPathGuard()
        );
        registry.refresh();

        LLM llm = Mockito.mock(LLM.class);
        Mockito.when(llm.toolAsk(Mockito.any(ToolAskRequest.class)))
                .thenReturn(firstResponse())
                .thenReturn(secondResponse());

        SkillExecutor skillExecutor = new SkillExecutor(
                registry,
                options,
                llm,
                new DefaultToolRunner()
        );
        SkillExecuteTool tool = new SkillExecuteTool(
                "skill_execute_tool",
                "执行 skill",
                Map.of("type", "object"),
                skillExecutor
        );

        ToolCollection toolCollection = new ToolCollection(List.of(
                new FakeFileReadTool(),
                tool
        ));

        AgentContext context = AgentContext.builder()
                .requestId("req-skill-1")
                .sessionId("session-skill-1")
                .traceId("trace-skill-1")
                .query("请读取 README 并总结")
                .task("请读取 README 并总结")
                .toolCollection(toolCollection)
                .attributes(new java.util.concurrent.ConcurrentHashMap<>())
                .build();
        context.setAttribute("runId", "run-skill-1");
        context.setAttribute("reactModel", "default-chat");

        SkillExecutionResult result = (SkillExecutionResult) tool.execute(
                ToolInvokeRequest.builder()
                        .toolName("skill_execute_tool")
                        .toolCallId("skill-call-1")
                        .arguments(Map.of(
                                "skill_name", "workspace-readme-summarizer",
                                "task", "请读取 README 并给出总结",
                                "arguments", Map.of(
                                        "readme_path", "ai-agent-station-study-tools-python/README.md"
                                )
                        ))
                        .build(),
                context
        );

        Assert.assertTrue(result.isSuccess());
        Assert.assertEquals("workspace-readme-summarizer", result.getSkillName());
        Assert.assertTrue(result.getUsedTools().contains("file_read"));
        Assert.assertTrue(result.getFinalAnswer().contains("README"));
    }

    private ToolAskResponse firstResponse() {
        return ToolAskResponse.builder()
                .completed(false)
                .thought("先读取 README")
                .toolCalls(List.of(
                        ToolCall.builder()
                                .id("tool-call-1")
                                .type("function")
                                .function(ToolCall.Function.builder()
                                        .name("file_read")
                                        .arguments("{\"path\":\"ai-agent-station-study-tools-python/README.md\"}")
                                        .build())
                                .build()
                ))
                .build();
    }

    private ToolAskResponse secondResponse() {
        return ToolAskResponse.builder()
                .completed(true)
                .thought("README 已读取，内容主要介绍 Python 工具服务的启动方式、接口和用途。")
                .toolCalls(List.of())
                .build();
    }

    private Path resolveSkillRoot() {
        Path current = Paths.get("").toAbsolutePath().normalize();
        if (current.getFileName() != null && "ai-agent-station-study-app".equals(current.getFileName().toString())) {
            current = current.getParent();
        }
        return current.resolve("runtime").resolve("skills").normalize();
    }

    private static class FakeFileReadTool implements com.flocier.domain.agent.runtime.agent.tool.BaseTool {

        @Override
        public String name() {
            return "file_read";
        }

        @Override
        public String description() {
            return "读取文件";
        }

        @Override
        public Object params() {
            return Map.of("type", "object");
        }

        @Override
        public Object execute(Object input, AgentContext context) {
            return "README 内容：这是一个 Python 工具服务，提供文件读取、搜索与产物保存能力。";
        }
    }
}
