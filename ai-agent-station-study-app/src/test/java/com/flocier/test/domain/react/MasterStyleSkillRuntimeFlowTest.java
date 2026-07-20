package com.flocier.test.domain.react;

import com.flocier.domain.agent.runtime.agent.react.prompt.ReactPromptTemplateRenderer;
import org.junit.Assert;
import org.junit.Test;

import java.util.Map;

public class MasterStyleSkillRuntimeFlowTest {

    @Test
    public void shouldPreferMasterStyleSkillToolsInRenderedReactPrompt() {
        ReactPromptTemplateRenderer renderer = new ReactPromptTemplateRenderer();

        String prompt = renderer.render("""
                你是一个 ReAct Agent。
                可用工具：
                {{tool_list}}
                """, Map.of(
                "tool_list", """
                        - skill_tool
                        - skill_read_tool
                        - skill_script_runner_tool
                        - skill_execute_tool
                        """
        ));

        Assert.assertTrue(prompt.contains("普通 skill 使用优先选择 skill_tool"));
        Assert.assertTrue(prompt.contains("skill_script_runner_tool"));
        Assert.assertTrue(prompt.contains("skill_execute_tool 仅作为兼容或高级封装入口"));
    }
}
