package com.flocier.domain.agent.runtime.skill;

import jakarta.annotation.PostConstruct;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Collectors;

/**
 * 默认 skill 注册中心。
 */
@Slf4j
@Component
public class DefaultSkillRegistry implements SkillRegistry {

    private final SkillRuntimeOptions skillRuntimeOptions;
    private final SkillParser skillParser;
    private final SkillPathGuard skillPathGuard;

    private volatile Map<String, SkillDefinition> skillMap = new LinkedHashMap<>();
    private volatile List<Path> allowedRoots = new ArrayList<>();

    public DefaultSkillRegistry(SkillRuntimeOptions skillRuntimeOptions,
                                SkillParser skillParser,
                                SkillPathGuard skillPathGuard) {
        this.skillRuntimeOptions = skillRuntimeOptions;
        this.skillParser = skillParser;
        this.skillPathGuard = skillPathGuard;
    }

    @PostConstruct
    public void init() {
        refresh();
    }

    @Override
    public synchronized void refresh() {
        Map<String, SkillDefinition> refreshed = new LinkedHashMap<>();
        List<Path> roots = new ArrayList<>();
        if (!skillRuntimeOptions.isEnabled()) {
            this.skillMap = refreshed;
            this.allowedRoots = roots;
            return;
        }
        for (String directory : skillRuntimeOptions.getDirectories()) {
            if (!StringUtils.hasText(directory)) {
                continue;
            }
            Path root = resolveSkillRoot(directory);
            roots.add(root);
            if (!Files.isDirectory(root)) {
                log.info("skill root not found, skip scan. root={}", root);
                continue;
            }
            try (var stream = Files.list(root)) {
                List<Path> skillDirs = stream
                        .filter(Files::isDirectory)
                        .sorted(Comparator.comparing(path -> path.getFileName().toString()))
                        .toList();
                for (Path skillDir : skillDirs) {
                    SkillDefinition definition = skillParser.parse(skillDir, skillRuntimeOptions);
                    String name = definition.getName();
                    if (refreshed.containsKey(name)) {
                        throw new IllegalStateException("Duplicate skill name detected: " + name);
                    }
                    refreshed.put(name, definition);
                }
            } catch (IOException e) {
                throw new IllegalStateException("Failed to scan skill directory: " + root, e);
            }
        }
        this.skillMap = refreshed;
        this.allowedRoots = roots;
        log.info("skill registry refreshed, totalSkills={}, roots={}", refreshed.size(), roots);
    }

    @Override
    public List<SkillDefinition> listSkills() {
        return new ArrayList<>(skillMap.values());
    }

    @Override
    public Optional<SkillDefinition> findSkill(String skillName) {
        if (!StringUtils.hasText(skillName)) {
            return Optional.empty();
        }
        SkillDefinition direct = skillMap.get(skillName);
        if (direct != null) {
            return Optional.of(direct);
        }
        return skillMap.values().stream()
                .filter(item -> skillName.equals(item.getSkillId()))
                .findFirst();
    }

    @Override
    public SkillDefinition getRequiredSkill(String skillName) {
        return findSkill(skillName)
                .orElseThrow(() -> new IllegalStateException("Skill not found: " + skillName));
    }

    @Override
    public SkillScriptDefinition getRequiredScript(String skillName, String scriptName) {
        SkillDefinition definition = getRequiredSkill(skillName);
        return definition.getScripts().stream()
                .filter(item -> scriptName.equals(item.getScriptName()))
                .findFirst()
                .orElseThrow(() -> new IllegalStateException("Skill script not found: " + skillName + "/" + scriptName));
    }

    @Override
    public Path assertPathAllowed(Path path) {
        return skillPathGuard.assertPathAllowed(path, allowedRoots);
    }

    @Override
    public String buildSkillDescription() {
        return listSkills().stream()
                .limit(skillRuntimeOptions.getMaxListEntries())
                .map(skill -> "- name: " + skill.getName()
                        + "\n  title: " + safe(skill.getTitle())
                        + "\n  description: " + safe(skill.getDescription())
                        + "\n  tools: " + String.join(", ", skill.getToolRequirements()))
                .collect(Collectors.joining("\n"));
    }

    private String safe(String value) {
        return value == null ? "" : value;
    }

    /**
     * 统一解析 skill 根目录。
     * 在 IDEA/JUnit 从 `ai-agent-station-study-app` 模块目录启动时，
     * 相对路径 `runtime/skills` 会先落到模块目录下，这里增加一次父目录回退，
     * 以便正确定位到项目根目录下的 `runtime/skills`。
     */
    private Path resolveSkillRoot(String directory) {
        Path candidate = Paths.get(directory).toAbsolutePath().normalize();
        if (Files.isDirectory(candidate)) {
            return candidate;
        }
        if (Paths.get(directory).isAbsolute()) {
            return candidate;
        }
        Path current = Paths.get("").toAbsolutePath().normalize();
        if (current.getParent() != null) {
            Path parentCandidate = current.getParent().resolve(directory).toAbsolutePath().normalize();
            if (Files.isDirectory(parentCandidate)) {
                return parentCandidate;
            }
        }
        return candidate;
    }
}
