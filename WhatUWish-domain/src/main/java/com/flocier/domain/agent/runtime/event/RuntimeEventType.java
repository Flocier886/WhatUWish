package com.flocier.domain.agent.runtime.event;

/** 面向运行展示消费者的稳定事件类别。 */
public enum RuntimeEventType {
    RUN_STARTED,
    INPUT_FILE,
    RUN_STATUS,
    /** 模型原生 CoT / {@code <think>} 抽取；没有 reasoning 时不发。 */
    LLM_REASONING,
    LLM_RESPONSE,
    /** 上下文占用快照；non-terminal，不结束 Run。 */
    CONTEXT_USAGE,
    /** 瞬态失败后的重试/备用模型切换；non-terminal，不结束 Run。 */
    LLM_RETRY,
    /** 最终失败的模型步骤（已落账本）；non-terminal，Run 终态仍由 RUN_FAILED 表达。 */
    LLM_FAILED,
    /** 仅当前 Live Run 可见的 LLM 正文/思考增量；不落账本、不进 replay（T-11）。 */
    LLM_STREAM_DELTA,
    /** 仅当前 Live Run 可见的工具参数增量；不落账本、不进 replay（T-142a）。 */
    TOOL_ARGS_DELTA,
    TOOL_STARTED,
    TOOL_PROGRESS,
    /** 仅当前 Live Run 可见的 Report 正文增量；不属于可回放账本事实。 */
    REPORT_CONTENT_DELTA,
    TOOL_RESULT,
    ARTIFACT_CREATED,
    DESKTOP_CONTROL,
    RUN_WAITING_USER_INPUT,
    RUN_COMPLETED,
    RUN_FAILED,
    RUN_CANCELLED,
    /** Run 被编辑/重生成/回退替代；durable non-terminal，账本不物理删除。 */
    RUN_SUPERSEDED
}
