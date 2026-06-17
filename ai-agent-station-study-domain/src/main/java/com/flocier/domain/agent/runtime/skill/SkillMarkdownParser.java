package com.flocier.domain.agent.runtime.skill;

import org.springframework.stereotype.Component;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

/**
 * SKILL.md 读取器。
 */
@Component
public class SkillMarkdownParser {

    public String parse(Path markdownPath, int maxReadChars) throws IOException {
        String content = Files.readString(markdownPath, StandardCharsets.UTF_8);
        if (maxReadChars <= 0 || content.length() <= maxReadChars) {
            return content;
        }
        return content.substring(0, maxReadChars);
    }
}
