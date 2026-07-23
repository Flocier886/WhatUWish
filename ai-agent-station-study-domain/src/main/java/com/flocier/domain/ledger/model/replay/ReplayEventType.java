package com.flocier.domain.ledger.model.replay;

/** 展示型执行回放的通用事件类型。 */
public enum ReplayEventType {
    LLM_RESPONSE,
    TOOL_RESULT,
    ARTIFACT,
    FINAL_RESULT,
    RUN_FAILURE
}
