package com.flocier.domain.agent.runtime.agent.tool.cli;

/** 产物捕获失败分类；code 进入 tool result、observation 与事件的可读字段。 */
public enum CliArtifactFailure {
    NONE(null, ""),
    CAPTURE_OUTSIDE_WORKSPACE("CAPTURE_OUTSIDE_WORKSPACE", "输出目录不在受控工作区范围内"),
    CAPTURE_TOO_MANY_FILES("CAPTURE_TOO_MANY_FILES", "本次生成文件数超过上限"),
    CAPTURE_FILE_TOO_LARGE("CAPTURE_FILE_TOO_LARGE", "单个文件超过大小上限"),
    CAPTURE_TOTAL_TOO_LARGE("CAPTURE_TOTAL_TOO_LARGE", "本次生成文件总量超过上限"),
    CAPTURE_SYMLINK_REJECTED("CAPTURE_SYMLINK_REJECTED", "输出路径包含符号链接"),
    CAPTURE_BUSY("CAPTURE_BUSY", "同类产物捕获正在进行，请稍后重试"),
    CAPTURE_REGISTRATION_FAILED("CAPTURE_REGISTRATION_FAILED", "Artifact 登记失败；文件仍保留在会话工作区");

    private final String code;
    private final String message;

    CliArtifactFailure(String code, String message) {
        this.code = code;
        this.message = message;
    }

    public String code() {
        return code;
    }

    public String message() {
        return message;
    }
}
