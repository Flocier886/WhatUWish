package com.flocier.domain.agent.runtime;

import com.flocier.domain.agent.reactor.config.ReactorConfig;
import com.flocier.domain.agent.runtime.skill.SkillRuntimeOptions;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

/**
 * ReAct 运行时共享的配置聚合器。
 */
@Component
@RequiredArgsConstructor
public class RuntimeDependencies {

    private final ReactorConfig reactorConfig;

    public ReactorConfig reactorConfig() {
        return reactorConfig;
    }

    public SkillRuntimeOptions skillRuntimeOptions() {
        return reactorConfig.getSkillRuntimeOptions();
    }
}
