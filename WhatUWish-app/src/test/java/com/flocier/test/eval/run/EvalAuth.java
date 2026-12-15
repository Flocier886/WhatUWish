package com.flocier.test.eval.run;

import java.net.http.HttpRequest;

/**
 * 真实 Runtime 评测的认证头注入。
 *
 * <p>Runtime HTTP API 默认拒绝匿名请求（{@code /api/v1/runtime-events/**}、会话签发、回放、
 * Artifact 下载均需 Bearer 令牌）。令牌只从系统属性 {@code eval.accessToken} 或环境变量
 * {@code EVAL_ACCESS_TOKEN} 读取，不落报告、不写日志、不回显。</p>
 */
final class EvalAuth {
    static final String TOKEN_PROPERTY = "eval.accessToken";
    static final String TOKEN_ENV = "EVAL_ACCESS_TOKEN";

    private EvalAuth() {
    }

    static String token() {
        String token = System.getProperty(TOKEN_PROPERTY);
        if (token == null || token.isBlank()) {
            token = System.getenv(TOKEN_ENV);
        }
        return token == null || token.isBlank() ? null : token.trim();
    }

    static HttpRequest.Builder apply(HttpRequest.Builder builder) {
        String token = token();
        return token == null ? builder : builder.header("Authorization", "Bearer " + token);
    }
}
