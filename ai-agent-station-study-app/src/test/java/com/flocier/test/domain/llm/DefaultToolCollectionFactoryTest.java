package com.flocier.test.domain.llm;

import com.flocier.domain.agent.reactor.config.ReactorConfig;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.DefaultMcpToolAccessor;
import com.flocier.domain.agent.runtime.agent.tool.DefaultToolCollectionFactory;
import com.flocier.domain.agent.runtime.agent.tool.DefaultToolRunner;
import com.flocier.domain.agent.runtime.agent.tool.ToolCollection;
import com.flocier.domain.agent.runtime.agent.tool.impl.PythonToolClient;
import com.flocier.domain.agent.runtime.llm.LLM;
import com.flocier.domain.agent.runtime.skill.DefaultSkillParser;
import com.flocier.domain.agent.runtime.skill.DefaultSkillRegistry;
import com.flocier.domain.agent.runtime.skill.SkillExecutor;
import com.flocier.domain.agent.runtime.skill.SkillMarkdownParser;
import com.flocier.domain.agent.runtime.skill.SkillPathGuard;
import com.flocier.domain.agent.runtime.skill.SkillRuntimeOptions;
import com.flocier.domain.agent.runtime.skill.SkillYamlParser;
import org.junit.Test;
import org.mockito.Mockito;
import org.springframework.test.util.ReflectionTestUtils;

import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class DefaultToolCollectionFactoryTest {

    @Test
    public void shouldCreateRealPythonToolCollectionFromReactorConfig() {
        ReactorConfig reactorConfig = new ReactorConfig();

        Map<String, Map<String, Object>> tools = new LinkedHashMap<>();
        tools.put("web_fetch", mapOf(
                "name", "web_fetch",
                "type", "python",
                "description", "抓取网页正文",
                "enabled", true,
                "pythonService", "http://localhost:18081",
                "pythonEndpoint", "/api/v1/tools/execute",
                "params", Map.of("type", "object")
        ));
        tools.put("file_read", mapOf(
                "name", "file_read",
                "type", "python",
                "description", "读取本地文件",
                "enabled", true,
                "pythonService", "http://localhost:18081",
                "pythonEndpoint", "/api/v1/tools/execute",
                "params", Map.of("type", "object")
        ));
        ReflectionTestUtils.setField(reactorConfig, "toolConfigMap", tools);
        ReflectionTestUtils.setField(reactorConfig, "toolDefaults", Map.of("enabledTools", List.of("web_fetch", "file_read")));
        ReflectionTestUtils.setField(reactorConfig, "skillRuntimeOptions", SkillRuntimeOptions.builder()
                .enabled(true)
                .directories(List.of(resolveSkillRoot().toString()))
                .reactEnabled(true)
                .workflowEnabled(false)
                .maxReadChars(16000)
                .maxListEntries(20)
                .maxSearchMatches(20)
                .maxExecutionSteps(3)
                .defaultScriptTimeoutSeconds(30)
                .maxScriptTimeoutSeconds(120)
                .allowedScriptRuntimes(List.of("python"))
                .masterStyleToolsEnabled(true)
                .build());

        DefaultToolCollectionFactory factory = new DefaultToolCollectionFactory();
        ReflectionTestUtils.setField(factory, "reactorConfig", reactorConfig);
        ReflectionTestUtils.setField(factory, "mcpToolAccessor", new DefaultMcpToolAccessor());
        ReflectionTestUtils.setField(factory, "pythonToolClient", new PythonToolClient());
        DefaultSkillRegistry skillRegistry = new DefaultSkillRegistry(
                reactorConfig.getSkillRuntimeOptions(),
                new DefaultSkillParser(new SkillYamlParser(), new SkillMarkdownParser()),
                new SkillPathGuard()
        );
        skillRegistry.refresh();
        ReflectionTestUtils.setField(factory, "skillRegistry", skillRegistry);
        ReflectionTestUtils.setField(factory, "skillExecutor", new SkillExecutor(
                skillRegistry,
                reactorConfig.getSkillRuntimeOptions(),
                Mockito.mock(LLM.class),
                new DefaultToolRunner()
        ));
        ReflectionTestUtils.setField(factory, "skillPathGuard", new SkillPathGuard());

        ToolCollection toolCollection = factory.create(AgentContext.builder().build());

        assertEquals(8, toolCollection.listTools().size());
        assertTrue(toolCollection.describeTools().contains("web_fetch"));
        assertTrue(toolCollection.describeTools().contains("file_read"));
        assertTrue(toolCollection.describeTools().contains("skill_tool"));
        assertTrue(toolCollection.describeTools().contains("skill_read_tool"));
        assertTrue(toolCollection.describeTools().contains("skill_list_directory_tool"));
        assertTrue(toolCollection.describeTools().contains("skill_glob_tool"));
        assertTrue(toolCollection.describeTools().contains("skill_grep_tool"));
        assertTrue(toolCollection.describeTools().contains("skill_script_runner_tool"));
        assertFalse(toolCollection.describeTools().contains("skill_execute_tool"));
    }

    private Map<String, Object> mapOf(Object... values) {
        Map<String, Object> map = new LinkedHashMap<>();
        for (int i = 0; i < values.length; i += 2) {
            map.put(String.valueOf(values[i]), values[i + 1]);
        }
        return map;
    }

    private static Path resolveSkillRoot() {
        Path current = Paths.get("").toAbsolutePath().normalize();
        if (current.getFileName() != null && "ai-agent-station-study-app".equals(current.getFileName().toString())) {
            current = current.getParent();
        }
        return current.resolve("runtime").resolve("skills").normalize();
    }
}
