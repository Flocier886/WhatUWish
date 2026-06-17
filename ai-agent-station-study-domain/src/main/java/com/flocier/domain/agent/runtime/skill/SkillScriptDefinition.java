package com.flocier.domain.agent.runtime.skill;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * Skill 下挂脚本定义。
 * 第一版先完成结构建模，为后续脚本型 skill 预留统一描述方式。
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class SkillScriptDefinition {

    /** 脚本名称。 */
    private String scriptName;
    /** 相对 skill 根目录的脚本路径。 */
    private String relativePath;
    /** 运行时类型，例如 python、node、shell。 */
    private String runtime;
    /** 脚本用途说明。 */
    private String description;
    /** 超时时间，单位秒。 */
    private Integer timeoutSeconds;
}
