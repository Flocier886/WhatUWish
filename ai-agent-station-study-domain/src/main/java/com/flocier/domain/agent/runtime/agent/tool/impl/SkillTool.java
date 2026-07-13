package com.flocier.domain.agent.runtime.agent.tool.impl;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.BaseTool;
import com.flocier.domain.agent.runtime.agent.tool.ToolResultPayload;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.skill.SkillDefinition;
import com.flocier.domain.agent.runtime.skill.SkillRegistry;
import com.flocier.domain.agent.runtime.skill.SkillRuntimeOptions;
import lombok.RequiredArgsConstructor;
import org.springframework.util.StringUtils;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Skill 信息读取工具。
 */
@RequiredArgsConstructor
public class SkillTool implements BaseTool {

    private final String name;
    private final String description;
    private final Object params;
    private final SkillRegistry skillRegistry;
    private final SkillRuntimeOptions skillRuntimeOptions;

    @Override
    public String name() {
        return name;
    }

    @Override
    public String description() {
        return description;
    }

    @Override
    public Object params() {
        return params;
    }

    @Override
    public Object execute(Object input, AgentContext context) {
        Map<String, Object> arguments = input instanceof ToolInvokeRequest request
                ? request.getArguments()
                : Map.of();
        String skillName = arguments == null ? null : stringValue(arguments.get("skill_name"));
        if (!StringUtils.hasText(skillName)) {
            Map<String, Object> result = buildListPayload();
            return ToolResultPayload.builder()
                    .success(true)
                    .status("success")
                    .toolResult("已返回当前可用 skill 列表。")
                    .llmObservation("已获取可用 skill 列表，可继续选择合适的 skill。")
                    .structuredOutput(result)
                    .rawPayload(result)
                    .build();
        }
        SkillDefinition skill = skillRegistry.getRequiredSkill(skillName);
        Map<String, Object> result = buildDetailPayload(skill, asBoolean(arguments.get("include_content"), false));
        return ToolResultPayload.builder()
                .success(true)
                .status("success")
                .toolResult("已读取 skill " + skill.getName() + " 的定义信息。")
                .llmObservation("已获取 skill " + skill.getName() + " 的定义，可据此决定是否执行该 skill。")
                .structuredOutput(result)
                .rawPayload(result)
                .build();
    }

    private Map<String, Object> buildListPayload() {
        Map<String, Object> result = new LinkedHashMap<>();
        List<Map<String, Object>> skills = skillRegistry.listSkills().stream()
                .limit(skillRuntimeOptions.getMaxListEntries())
                .map(skill -> {
                    Map<String, Object> item = new LinkedHashMap<>();
                    item.put("name", skill.getName());
                    item.put("title", skill.getTitle());
                    item.put("description", skill.getDescription());
                    item.put("tools", skill.getToolRequirements());
                    item.put("tags", skill.getTags());
                    return item;
                })
                .toList();
        result.put("skills", skills);
        result.put("count", skills.size());
        return result;
    }

    private Map<String, Object> buildDetailPayload(SkillDefinition skill, boolean includeContent) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("skillId", skill.getSkillId());
        result.put("name", skill.getName());
        result.put("title", skill.getTitle());
        result.put("description", skill.getDescription());
        result.put("scenario", skill.getScenario());
        result.put("version", skill.getVersion());
        result.put("tools", skill.getToolRequirements());
        result.put("tags", skill.getTags());
        result.put("constraints", skill.getConstraints());
        result.put("basePath", skill.getBasePath() == null ? null : skill.getBasePath().toString());
        result.put("promptTemplateKeys", skill.getPromptTemplates().keySet());
        if (includeContent) {
            result.put("content", skill.getContent());
            result.put("promptTemplates", skill.getPromptTemplates());
        }
        return result;
    }

    private boolean asBoolean(Object raw, boolean defaultValue) {
        if (raw == null) {
            return defaultValue;
        }
        if (raw instanceof Boolean bool) {
            return bool;
        }
        return Boolean.parseBoolean(String.valueOf(raw));
    }

    private String stringValue(Object raw) {
        return raw == null ? null : String.valueOf(raw);
    }
}
