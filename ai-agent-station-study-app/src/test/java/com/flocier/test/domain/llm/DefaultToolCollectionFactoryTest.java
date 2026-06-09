package com.flocier.test.domain.llm;

import com.flocier.domain.agent.reactor.config.ReactorConfig;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.DefaultMcpToolAccessor;
import com.flocier.domain.agent.runtime.agent.tool.DefaultToolCollectionFactory;
import com.flocier.domain.agent.runtime.agent.tool.ToolCollection;
import org.junit.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

public class DefaultToolCollectionFactoryTest {

    @Test
    public void shouldCreateToolCollectionFromReactorConfig() {
        ReactorConfig reactorConfig = new ReactorConfig();

        Map<String, Map<String, Object>> tools = new LinkedHashMap<>();
        tools.put("echo_tool", mapOf(
                "name", "echo_tool",
                "type", "java",
                "description", "回显工具",
                "enabled", true,
                "params", Map.of("type", "object")
        ));
        tools.put("python_echo_tool", mapOf(
                "name", "python_echo_tool",
                "type", "python",
                "description", "python 工具",
                "enabled", true,
                "pythonService", "python-tool-runtime",
                "pythonEndpoint", "/tools/echo",
                "params", Map.of("type", "object")
        ));
        ReflectionTestUtils.setField(reactorConfig, "toolConfigMap", tools);
        ReflectionTestUtils.setField(reactorConfig, "toolDefaults", Map.of("enabledTools", List.of("echo_tool", "python_echo_tool")));

        DefaultToolCollectionFactory factory = new DefaultToolCollectionFactory();
        ReflectionTestUtils.setField(factory, "reactorConfig", reactorConfig);
        ReflectionTestUtils.setField(factory, "mcpToolAccessor", new DefaultMcpToolAccessor());

        ToolCollection toolCollection = factory.create(AgentContext.builder().build());

        assertEquals(2, toolCollection.listTools().size());
        assertTrue(toolCollection.describeTools().contains("echo_tool"));
        assertTrue(toolCollection.describeTools().contains("python_echo_tool"));
    }

    private Map<String, Object> mapOf(Object... values) {
        Map<String, Object> map = new LinkedHashMap<>();
        for (int i = 0; i < values.length; i += 2) {
            map.put(String.valueOf(values[i]), values[i + 1]);
        }
        return map;
    }
}
