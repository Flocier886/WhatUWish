package com.flocier.test.domain.llm;

import com.flocier.domain.agent.runtime.agent.tool.ToolCollection;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.BaseTool;
import org.junit.Test;

import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertTrue;

public class ToolCollectionTest {

    @Test
    public void shouldDescribeRegisteredTools() {
        ToolCollection toolCollection = new ToolCollection(List.of(
                new BaseTool() {
                    @Override public String name() { return "echo_tool"; }
                    @Override public String description() { return "回显输入参数"; }
                    @Override public Object params() { return Map.of("type", "object"); }
                    @Override public Object execute(Object input, AgentContext context) { return input; }
                }
        ));

        String description = toolCollection.describeTools();

        assertTrue(description.contains("echo_tool"));
        assertTrue(description.contains("回显输入参数"));
    }
}
