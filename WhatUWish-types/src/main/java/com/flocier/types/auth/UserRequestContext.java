package com.flocier.types.auth;

import com.flocier.types.auth.exception.AuthenticationException;

/**
 * 请求线程内的身份上下文。只服务请求线程；跨线程执行必须显式传 userId，
 * 或在异步入口用 {@link #restore(AuthenticatedUser)} 重绑并在 finally 中恢复。
 */
public final class UserRequestContext {

    private static final ThreadLocal<AuthenticatedUser> HOLDER = new ThreadLocal<>();

    private UserRequestContext() {
    }

    public static void bind(AuthenticatedUser user) {
        if (user == null) {
            HOLDER.remove();
            return;
        }
        HOLDER.set(user);
    }

    public static AuthenticatedUser current() {
        return HOLDER.get();
    }

    public static AuthenticatedUser require() {
        AuthenticatedUser user = current();
        if (user == null) {
            throw new AuthenticationException("UNAUTHENTICATED", "当前请求缺少认证身份");
        }
        return user;
    }

    public static String currentUserId() {
        AuthenticatedUser user = current();
        return user == null ? null : user.getUserId();
    }

    public static String requireUserId() {
        return require().getUserId();
    }

    /** 恢复为先前身份；传 null 表示清理。用于嵌套绑定与异步任务收尾。 */
    public static void restore(AuthenticatedUser previous) {
        bind(previous);
    }

    public static void clear() {
        HOLDER.remove();
    }
}
