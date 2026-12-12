package com.flocier.application.agent.runtimeevent.supersede;

/** 服务端回合替代模式。 */
public enum SupersedeMode {
    /** 编辑最后一轮用户消息并以新消息重跑。 */
    EDIT,
    /** 保留旧输入，重新生成最后一轮。 */
    REGENERATE,
    /** 回退到目标 Run，隐藏目标及其后所有可见 Run。 */
    REVERT;

    /** 只接受 /run 上的 EDIT / REGENERATE；其他值按 422 处理。 */
    public static SupersedeMode parseRequestMode(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new SupersedeValidationException("SUPERSEDE_MODE_REQUIRED", "替代模式不能为空");
        }
        SupersedeMode mode;
        try {
            mode = SupersedeMode.valueOf(raw.trim().toUpperCase(java.util.Locale.ROOT));
        } catch (IllegalArgumentException invalid) {
            throw new SupersedeValidationException("SUPERSEDE_MODE_INVALID", "仅支持 EDIT 或 REGENERATE");
        }
        if (mode == REVERT) {
            throw new SupersedeValidationException("SUPERSEDE_MODE_INVALID", "回退请使用 runs/{runId}/revert");
        }
        return mode;
    }
}
