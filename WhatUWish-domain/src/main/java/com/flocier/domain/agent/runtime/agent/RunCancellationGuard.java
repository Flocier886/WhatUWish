package com.flocier.domain.agent.runtime.agent;

/** 统一的取消检查入口，避免各执行节点各自解释 token 语义。 */
public final class RunCancellationGuard {

    private RunCancellationGuard() {
    }

    public static boolean isCancelled(AgentContext context) {
        if (context == null) {
            return false;
        }
        RunCancellationToken token = context.getCancellationToken();
        return token != null && token.isCancelled();
    }

    public static void throwIfCancelled(AgentContext context) {
        if (isCancelled(context)) {
            throw new RunCancelledException();
        }
    }
}
