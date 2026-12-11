package com.flocier.application.agent.file;

/** 工作区打包超出单文件/总量上限；code 稳定，HTTP 边界映射为 413。 */
public class WorkspaceArchiveLimitException extends RuntimeException {
    private final String code;

    public WorkspaceArchiveLimitException(String code, String message) {
        super(message);
        this.code = code;
    }

    public String getCode() {
        return code;
    }
}
