package com.flocier.domain.agent.runtime.agent.react.prompt;

import org.springframework.stereotype.Component;

import java.util.Map;

/**
 * ReAct Prompt 模板渲染器，仅支持简单占位符替换。
 */
@Component
public class ReactPromptTemplateRenderer {

    public String render(String template, Map<String, String> variables) {
        String rendered = template == null ? "" : template;
        if (variables == null || variables.isEmpty()) {
            return rendered;
        }
        for (Map.Entry<String, String> entry : variables.entrySet()) {
            String value = entry.getValue() == null ? "" : entry.getValue();
            rendered = rendered.replace("{{" + entry.getKey() + "}}", value);
        }
        rendered = appendMasterStyleSkillGuidance(rendered);
        return rendered;
    }

    /**
     * 当本轮工具集中出现 master 风格 skill 工具时，给模型一条短优先级约束。
     * 这条提示只影响工具选择，不改变旧 skill_execute_tool 的兼容可用性。
     */
    private String appendMasterStyleSkillGuidance(String rendered) {
        if (rendered == null
                || !rendered.contains("skill_tool")
                || rendered.contains("普通 skill 使用优先选择 skill_tool")) {
            return rendered;
        }
        return rendered + "\n\nSkill 使用约束：普通 skill 使用优先选择 skill_tool、skill_read_tool、skill_list_directory_tool、skill_glob_tool、skill_grep_tool 和 skill_script_runner_tool；skill_execute_tool 仅作为兼容或高级封装入口。";
    }
}
