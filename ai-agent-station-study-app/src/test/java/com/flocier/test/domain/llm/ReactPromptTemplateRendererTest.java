package com.flocier.test.domain.llm;

import com.flocier.domain.agent.runtime.agent.react.prompt.ReactPromptTemplateRenderer;
import org.junit.Test;

import java.util.Map;

import static org.junit.Assert.assertEquals;

public class ReactPromptTemplateRendererTest {

    @Test
    public void shouldRenderSimpleTemplateVariables() {
        ReactPromptTemplateRenderer renderer = new ReactPromptTemplateRenderer();

        String rendered = renderer.render(
                "task={{task}}, query={{query}}, tools={{tool_list}}",
                Map.of(
                        "task", "帮我处理一个任务",
                        "query", "你好",
                        "tool_list", "echo_tool"
                )
        );

        assertEquals("task=帮我处理一个任务, query=你好, tools=echo_tool", rendered);
    }
}
