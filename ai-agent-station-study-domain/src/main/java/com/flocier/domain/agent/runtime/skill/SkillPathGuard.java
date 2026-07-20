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

    /**
     * 校验候选路径必须位于指定 skill 包根目录内。
     * 这是 master 风格 skill 工具最重要的安全边界，避免模型通过相对路径读取包外文件。
     */
    public Path assertPathUnderRoot(Path path, Path root) {
        Path normalized = path.toAbsolutePath().normalize();
        Path normalizedRoot = root.toAbsolutePath().normalize();
        if (!normalized.startsWith(normalizedRoot)) {
            throw new IllegalArgumentException("Skill path is outside skill package: " + normalized);
        }
        return normalized;
    }
}
