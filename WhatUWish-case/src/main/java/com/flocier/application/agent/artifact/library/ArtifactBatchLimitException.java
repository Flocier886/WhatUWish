package com.flocier.application.agent.artifact.library;

/** 产物库批量下载打包超限；控制器在响应提交前映射为 413 与稳定业务码。 */
public class ArtifactBatchLimitException extends RuntimeException {

    private final String code;

    public ArtifactBatchLimitException(String code, String message) {
        super(message);
        this.code = code;
    }

    public String getCode() {
        return code;
    }
}
