package com.flocier.domain.agent.runtime.skill;

import org.springframework.stereotype.Component;

import java.nio.file.Path;
import java.util.List;

/**
 * Skill 路径边界守卫。
 * 统一限制 skill 只能访问注册目录下的文件。
 */
@Component
public class SkillPathGuard {

    public Path assertPathAllowed(Path path, List<Path> allowedRoots) {
        Path normalized = path.toAbsolutePath().normalize();
        for (Path root : allowedRoots) {
            Path normalizedRoot = root.toAbsolutePath().normalize();
            if (normalized.startsWith(normalizedRoot)) {
                return normalized;
            }
        }
        throw new IllegalArgumentException("Skill path is outside allowed roots: " + normalized);
    }
}
