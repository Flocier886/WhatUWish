package com.flocier.application.agent.runtimeevent.supersede;

import com.flocier.types.exception.ConflictException;

/**
 * 替代/回退的 409 冲突；携带客户端定位所需的 Run 身份。
 */
public class SupersedeConflictException extends ConflictException {

    private final String supersededByRunId;
    private final String tailRunId;

    private SupersedeConflictException(String code, String safeMessage, String supersededByRunId, String tailRunId) {
        super(code, safeMessage);
        this.supersededByRunId = supersededByRunId;
        this.tailRunId = tailRunId;
    }

    public static SupersedeConflictException alreadySuperseded(String supersededByRunId) {
        return new SupersedeConflictException("RUN_ALREADY_SUPERSEDED",
                "该运行已被替代，请刷新后查看", supersededByRunId, null);
    }

    public static SupersedeConflictException notTail(String tailRunId) {
        return new SupersedeConflictException("SUPERSEDE_NOT_TAIL",
                "只能编辑或重新生成会话中最后一轮", null, tailRunId);
    }

    public static SupersedeConflictException notTerminal(String status) {
        return new SupersedeConflictException("SUPERSEDE_RUN_NOT_TERMINAL",
                "只能替代已结束的运行", null, null);
    }

    public String getSupersededByRunId() {
        return supersededByRunId;
    }

    public String getTailRunId() {
        return tailRunId;
    }
}
