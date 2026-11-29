package com.flocier.domain.agent.runtime.agent;

/**
 * 协作式取消信号。执行循环只读该信号，不负责产生它；
 * 是否可取消、何时受理由应用层注册表决定。
 */
public interface RunCancellationToken {

    /** 用户已请求取消且尚未结束；执行链应尽快在检查点退出。 */
    boolean isCancelled();
}
