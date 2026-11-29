package com.flocier.application.agent.execute.cancel;

/**
 * 本人 Run 仍非终态但进程内没有活跃取消令牌（服务重启、worker 已释放但终态未回写）。
 * 必须显式 409，不能假装受理成功。
 */
public class RunNotCancellableException extends RuntimeException {

    private final String runId;

    public RunNotCancellableException(String runId) {
        super("该运行已结束，无法停止");
        this.runId = runId;
    }

    public String getRunId() {
        return runId;
    }
}
