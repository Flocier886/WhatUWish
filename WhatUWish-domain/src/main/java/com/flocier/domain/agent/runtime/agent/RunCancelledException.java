package com.flocier.domain.agent.runtime.agent;

/** 执行链在取消检查点主动退出；由应用层翻译为 Run 的 CANCELLED 终态。 */
public class RunCancelledException extends RuntimeException {

    public RunCancelledException() {
        super("run cancelled by user");
    }
}
