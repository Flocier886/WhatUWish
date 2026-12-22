package com.flocier.application.agent.image;

/**
 * 工作台执行仍非终态但进程内没有活跃取消句柄（服务重启、执行线程已释放但终态未回写）。
 * 与 Run 取消语义一致：显式 409，不能假装受理成功。
 */
public class ImageWorkbenchNotCancellableException extends RuntimeException {

    private final String executionId;

    public ImageWorkbenchNotCancellableException(String executionId) {
        super("图片生成当前无法停止");
        this.executionId = executionId;
    }

    public String getExecutionId() {
        return executionId;
    }
}
