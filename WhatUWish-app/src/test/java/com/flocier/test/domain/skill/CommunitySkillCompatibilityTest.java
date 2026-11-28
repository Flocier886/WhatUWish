package com.flocier.test.domain.skill;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.BaseTool;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.ToolResultPayload;
import com.flocier.domain.agent.runtime.agent.tool.builtin.SkillViewTool;
import com.flocier.domain.agent.runtime.skill.DefaultSkillParser;
import com.flocier.domain.agent.runtime.skill.DefaultSkillRegistry;
import com.flocier.domain.agent.runtime.skill.SkillDefinition;
import com.flocier.domain.agent.runtime.skill.SkillMarkdownParser;
import com.flocier.domain.agent.runtime.skill.SkillPathGuard;
import com.flocier.domain.agent.runtime.skill.SkillRuntimeOptions;
import com.flocier.domain.agent.runtime.skill.SkillScriptDefinition;
import com.flocier.domain.agent.runtime.skill.SkillYamlParser;
import org.junit.Assert;
import org.junit.Test;

import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.List;
import java.util.Map;

/** 验证从社区迁入的真实 skill 包能够直接进入 master-style 运行链。 */
public class CommunitySkillCompatibilityTest {

    private static final String SKILL_NAME = "github-deep-research";

    @Test
    @SuppressWarnings("unchecked")
    public void shouldLoadAndExploreMigratedGithubDeepResearchPackage() {
        SkillRuntimeOptions options = options();
        SkillPathGuard guard = new SkillPathGuard();
        DefaultSkillRegistry registry = registry(options, guard);
        AgentContext context = AgentContext.builder().build();
        SkillViewTool viewTool = new SkillViewTool(registry, guard);

        SkillDefinition skill = registry.getRequiredSkill(SKILL_NAME);
        Assert.assertEquals("compatible", skill.getCompatibilityStatus());
        SkillScriptDefinition script = skill.getScripts().stream()
                .filter(item -> "github_api".equals(item.getScriptName()))
                .findFirst()
                .orElseThrow();
        Assert.assertEquals("python", script.getRuntime());
        Assert.assertEquals("scripts/github_api.py", script.getRelativePath());

        ToolResultPayload detail = execute(viewTool,
                Map.of("name", SKILL_NAME), context);
        Assert.assertTrue(detail.isSuccess());
        Map<String, Object> detailOutput = (Map<String, Object>) detail.getStructuredOutput();
        Assert.assertTrue(String.valueOf(detailOutput.get("content")).contains("Round 1 - GitHub API"));
        Assert.assertTrue(String.valueOf(detailOutput.get("availableScripts")).contains("github_api"));
        Assert.assertTrue(String.valueOf(detailOutput.get("linkedFiles")).contains("assets/report_template.md"));

        ToolResultPayload read = execute(viewTool,
                Map.of("name", SKILL_NAME, "file_path", "assets/report_template.md"), context);
        Assert.assertTrue(read.isSuccess());
        Assert.assertTrue(String.valueOf(((Map<String, Object>) read.getStructuredOutput()).get("content"))
                .contains("Executive Summary"));
    }

    private ToolResultPayload execute(BaseTool tool, Map<String, Object> arguments, AgentContext context) {
        ToolInvokeRequest request = ToolInvokeRequest.builder().toolName(tool.name()).arguments(arguments).build();
        return (ToolResultPayload) tool.execute(request, context);
    }

    private DefaultSkillRegistry registry(SkillRuntimeOptions options, SkillPathGuard guard) {
        DefaultSkillRegistry registry = new DefaultSkillRegistry(
                options,
                new DefaultSkillParser(new SkillYamlParser(), new SkillMarkdownParser()),
                guard
        );
        registry.refresh();
        return registry;
    }

    private SkillRuntimeOptions options() {
        return SkillRuntimeOptions.builder()
                .enabled(true)
                .directories(List.of(resolveSkillRoot().toString()))
                .maxReadChars(16000)
                .maxListEntries(20)
                .maxSearchMatches(20)
                .defaultScriptTimeoutSeconds(30)
                .maxScriptTimeoutSeconds(120)
                .allowedScriptRuntimes(List.of("python", "node", "shell", "powershell", "bat"))
                .allowFullContentRead(true)
                .masterStyleToolsEnabled(true)
                .build();
    }

    private Path resolveSkillRoot() {
        Path current = Paths.get("").toAbsolutePath().normalize();
        if (current.getFileName() != null && "WhatUWish-app".equals(current.getFileName().toString())) {
            current = current.getParent();
        }
        return current.resolve("runtime").resolve("skills").normalize();
    }
}
