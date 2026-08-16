package com.flocier.domain.agent.runtime.event;

/** 面向运行展示消费者的稳定事件类别。 */
public enum RuntimeEventType {
    RUN_STARTED,
    RUN_STATUS,
    LLM_RESPONSE,
    TOOL_STARTED,
    TOOL_PROGRESS,
    TOOL_RESULT,
    ARTIFACT_CREATED,
    RUN_COMPLETED,
    RUN_FAILED
}
