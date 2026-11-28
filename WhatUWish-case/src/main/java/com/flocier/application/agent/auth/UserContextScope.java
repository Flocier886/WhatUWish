package com.flocier.application.agent.auth;

import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import org.slf4j.MDC;

import java.util.Map;
import java.util.function.Supplier;

/**
 * 异步任务的身份边界：执行前保存当前 userId 与 MDC，重绑任务所属用户，
 * 结束后恢复。只作为显式传参的兜底，不替代归属参数。
 */
public final class UserContextScope {

    public static final String MDC_USER_ID = "userId";

    private UserContextScope() {
    }

    public static <T> T call(AuthenticatedUser user, Supplier<T> action) {
        return call(user, null, action);
    }

    /**
     * @param capturedMdc 任务提交线程捕获的 MDC，可为 null；传入时替换当前 MDC 上下文
     */
    public static <T> T call(AuthenticatedUser user, Map<String, String> capturedMdc, Supplier<T> action) {
        AuthenticatedUser previousUser = UserRequestContext.current();
        Map<String, String> previousMdc = MDC.getCopyOfContextMap();
        try {
            UserRequestContext.bind(user);
            if (capturedMdc != null) {
                MDC.setContextMap(capturedMdc);
            }
            if (user == null) {
                MDC.remove(MDC_USER_ID);
            } else {
                MDC.put(MDC_USER_ID, user.getUserId());
            }
            return action.get();
        } finally {
            UserRequestContext.restore(previousUser);
            if (previousMdc == null) {
                MDC.clear();
            } else {
                MDC.setContextMap(previousMdc);
            }
        }
    }

    public static void run(AuthenticatedUser user, Map<String, String> capturedMdc, Runnable action) {
        call(user, capturedMdc, () -> {
            action.run();
            return null;
        });
    }
}
