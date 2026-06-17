package com.flocier.domain.agent.runtime.skill;

import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 默认 skill 解析器。
 */
@Component
public class DefaultSkillParser implements SkillParser {

    private final SkillYamlParser skillYamlParser;
    private final SkillMarkdownParser skillMarkdownParser;

    public DefaultSkillParser(SkillYamlParser skillYamlParser,
                              SkillMarkdownParser skillMarkdownParser) {
        this.skillYamlParser = skillYamlParser;
        this.skillMarkdownParser = skillMarkdownParser;
    }

    @Override
    public SkillDefinition parse(Path skillDirectory, SkillRuntimeOptions options) throws IOException {
        Path yamlPath = skillDirectory.resolve("skill.yaml");
        Path markdownPath = skillDirectory.resolve("SKILL.md");
        if (!Files.exists(yamlPath)) {
            throw new IllegalStateException("Missing skill.yaml: " + skillDirectory);
        }
        if (!Files.exists(markdownPath)) {
            throw new IllegalStateException("Missing SKILL.md: " + skillDirectory);
        }

        SkillYamlParser.ParsedSkillYaml parsed = skillYamlParser.parse(yamlPath);
        Map<String, String> scalars = parsed.getScalars();
        Map<String, String> promptTemplatePaths = parsed.getPromptTemplatePaths();
        Map<String, String> promptTemplates = new LinkedHashMap<>();
        for (Map.Entry<String, String> entry : promptTemplatePaths.entrySet()) {
            if (!StringUtils.hasText(entry.getValue())) {
                continue;
            }
            Path promptPath = skillDirectory.resolve(entry.getValue()).normalize();
            promptTemplates.put(entry.getKey(), Files.readString(promptPath, StandardCharsets.UTF_8));
        }

        String skillName = firstNonBlank(scalars.get("name"), skillDirectory.getFileName().toString());
        return SkillDefinition.builder()
                .skillId(firstNonBlank(scalars.get("skillId"), skillName))
                .name(skillName)
                .title(firstNonBlank(scalars.get("title"), skillName))
                .description(scalars.get("description"))
                .scenario(scalars.get("scenario"))
                .version(firstNonBlank(scalars.get("version"), "1.0.0"))
                .basePath(skillDirectory.toAbsolutePath().normalize())
                .content(skillMarkdownParser.parse(markdownPath, options.getMaxReadChars()))
                .promptTemplates(promptTemplates)
                .toolRequirements(copyList(parsed.getLists().get("toolRequirements")))
                .tags(copyList(parsed.getLists().get("tags")))
                .constraints(copyList(parsed.getLists().get("constraints")))
                .inputSchema(parsed.scalarJsonMap("inputSchema"))
                .outputSchema(parsed.scalarJsonMap("outputSchema"))
                .build();
    }

    private List<String> copyList(List<String> source) {
        return source == null ? List.of() : List.copyOf(source);
    }

    private String firstNonBlank(String first, String fallback) {
        return StringUtils.hasText(first) ? first : fallback;
    }
}
