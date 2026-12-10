package com.flocier.trigger.http.auth;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.flocier.application.agent.auth.AuthApplicationService;
import com.flocier.trigger.http.ApiExceptionHandler;
import com.flocier.trigger.http.support.ApiErrorResponses;
import com.flocier.trigger.http.support.TraceContext;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.exception.AuthenticationException;
import com.flocier.types.exception.ApiErrorCode;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.List;
import java.util.Set;

/**
 * 统一认证过滤器：默认拒绝，白名单显式放行；解析 Bearer 后绑定请求级身份，
 * 请求结束恢复原上下文。管理接口额外校验 ADMIN 角色。
 */
public class AuthenticationFilter extends OncePerRequestFilter {

    private static final String BEARER_PREFIX = "Bearer ";
    private static final String ADMIN_PATH_PREFIX = "/api/v1/admin/";

    /** 公开路径：登录态建立前或自带其他凭证校验的入口。 */
    private static final Set<String> PUBLIC_PATHS = Set.of(
            "/api/auth/register",
            "/api/auth/login",
            "/api/auth/refresh",
            "/api/auth/logout",
            "/api/v1/health",
            "/actuator/health"
    );

    /** 自带配对/RPC 凭证的路径前缀，不依赖访问令牌。 */
    private static final List<String> PUBLIC_PREFIXES = List.of(
            "/internal/",
            "/api/v1/browser/relay",
            "/api/agent/browser/relay",
            "/api/v1/browser/claim",
            "/api/agent/browser/claim"
    );

    private final AuthApplicationService authApplicationService;
    private final ObjectMapper objectMapper;

    public AuthenticationFilter(AuthApplicationService authApplicationService, ObjectMapper objectMapper) {
        this.authApplicationService = authApplicationService;
        this.objectMapper = objectMapper;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return "OPTIONS".equalsIgnoreCase(request.getMethod()) || isPublic(request);
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String header = request.getHeader(HttpHeaders.AUTHORIZATION);
        if (header == null || !header.startsWith(BEARER_PREFIX)) {
            writeError(response, ApiErrorCode.AUTH_REQUIRED, "UNAUTHENTICATED", "请先登录");
            return;
        }

        AuthenticatedUser user;
        try {
            // 验签之外再核对服务端会话与账号状态，撤销后的 access token 不再放行。
            user = authApplicationService.verifyAccessToken(header.substring(BEARER_PREFIX.length()).trim());
        } catch (AuthenticationException exception) {
            writeError(response, ApiExceptionHandler.authErrorCode(exception.getCode()), exception.getCode(),
                    exception.getMessage());
            return;
        }

        if (request.getRequestURI().startsWith(ADMIN_PATH_PREFIX) && !user.isAdmin()) {
            writeError(response, ApiErrorCode.FORBIDDEN, "ADMIN_REQUIRED", "需要管理员权限");
            return;
        }

        AuthenticatedUser previous = UserRequestContext.current();
        UserRequestContext.bind(user);
        try {
            chain.doFilter(request, response);
        } finally {
            UserRequestContext.restore(previous);
        }
    }

    private boolean isPublic(HttpServletRequest request) {
        String path = request.getRequestURI();
        if (PUBLIC_PATHS.contains(path)) {
            return true;
        }
        for (String prefix : PUBLIC_PREFIXES) {
            if (path.startsWith(prefix)) {
                return true;
            }
        }
        return false;
    }

    private void writeError(HttpServletResponse response, ApiErrorCode errorCode, String code, String info)
            throws IOException {
        if (response.isCommitted()) {
            return;
        }
        String traceId = TraceContext.currentOrNew();
        response.setStatus(errorCode.getHttpStatus());
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        response.setCharacterEncoding("UTF-8");
        response.setHeader(TraceContext.HEADER_NAME, traceId);
        objectMapper.writeValue(response.getWriter(),
                ApiErrorResponses.body(errorCode, code, info, errorCode.getHttpStatus(), traceId));
    }
}
