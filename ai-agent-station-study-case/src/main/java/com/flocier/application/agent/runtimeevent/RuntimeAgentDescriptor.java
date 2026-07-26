package com.flocier.application.agent.runtimeevent;

/**
 * 面向运行时入口发布的 Agent 描述。
 *
 * <p>它表示可被当前 Runtime Event API 启动的能力，不等同于旧 {@code ai_agent}
 * 数据表中的运营配置。前端只能依据该目录选择可启动的运行时能力。</p>
 */
public record RuntimeAgentDescriptor(
        String agentId,
        String displayName,
        String description,
        String runtimeKind,
        boolean available
) {
}
