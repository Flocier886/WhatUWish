package com.flocier.trigger.http.auth;

import com.flocier.api.dto.AuthAccountResponseDTO;
import com.flocier.api.dto.AuthChangePasswordRequestDTO;
import com.flocier.api.dto.AuthLoginRequestDTO;
import com.flocier.api.dto.AuthRegisterRequestDTO;
import com.flocier.api.dto.AuthTokenResponseDTO;
import com.flocier.api.response.Response;
import com.flocier.application.agent.auth.AuthApplicationService;
import com.flocier.application.agent.auth.LoginRateLimiter;
import com.flocier.application.agent.auth.RegisterRateLimiter;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.config.AuthProperties;
import com.flocier.types.auth.exception.AuthenticationException;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseCookie;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.time.Duration;
import java.time.Instant;

/** 认证 HTTP 边界；刷新令牌只写入 HttpOnly Cookie，响应体不包含它。 */
@RestController
@RequestMapping("/api/auth")
@RequiredArgsConstructor
public class AuthController {

    private final AuthApplicationService authApplicationService;
    private final AuthProperties authProperties;
    private final LoginRateLimiter loginRateLimiter;
    private final RegisterRateLimiter registerRateLimiter;

    @PostMapping("/register")
    public ResponseEntity<Response<AuthTokenResponseDTO>> register(@RequestBody AuthRegisterRequestDTO request,
                                                                   HttpServletRequest httpRequest) {
        // 进入注册编排前先按客户端 IP 限流；响应与账号是否存在无关。
        registerRateLimiter.checkAndRecord(clientIp(httpRequest));
        AuthApplicationService.AuthTokenResult result = authApplicationService.register(
                request.getLoginName(), request.getPassword(), request.getNickname(),
                clientInfo(httpRequest), Instant.now());
        return tokenResponse(result);
    }

    @PostMapping("/login")
    public ResponseEntity<Response<AuthTokenResponseDTO>> login(@RequestBody AuthLoginRequestDTO request,
                                                                HttpServletRequest httpRequest) {
        String clientIp = clientIp(httpRequest);
        // 密码校验前先检查限流，避免被无限次在线尝试；限流与密码错误都不暴露账号存在性。
        loginRateLimiter.requireAllowed(request.getLoginName(), clientIp);
        AuthApplicationService.AuthTokenResult result;
        try {
            result = authApplicationService.login(
                    request.getLoginName(), request.getPassword(), clientInfo(httpRequest), Instant.now());
        } catch (AuthenticationException exception) {
            loginRateLimiter.recordFailure(request.getLoginName(), clientIp);
            throw exception;
        }
        loginRateLimiter.recordSuccess(request.getLoginName());
        return tokenResponse(result);
    }

    @PostMapping("/refresh")
    public ResponseEntity<Response<AuthTokenResponseDTO>> refresh(HttpServletRequest httpRequest) {
        AuthApplicationService.AuthTokenResult result = authApplicationService.refresh(
                readRefreshToken(httpRequest), clientInfo(httpRequest), Instant.now());
        return tokenResponse(result);
    }

    @PostMapping("/logout")
    public ResponseEntity<Response<Void>> logout(HttpServletRequest httpRequest) {
        authApplicationService.logout(readRefreshToken(httpRequest), Instant.now());
        return ResponseEntity.ok()
                .header(HttpHeaders.SET_COOKIE, clearRefreshCookie().toString())
                .body(Response.<Void>builder().code("0000").info("成功").build());
    }

    @PostMapping("/logout-all")
    public ResponseEntity<Response<Void>> logoutAll() {
        AuthenticatedUser user = UserRequestContext.require();
        authApplicationService.logoutAll(user, Instant.now());
        return ResponseEntity.ok()
                .header(HttpHeaders.SET_COOKIE, clearRefreshCookie().toString())
                .body(Response.<Void>builder().code("0000").info("成功").build());
    }

    @GetMapping("/me")
    public Response<AuthAccountResponseDTO> me() {
        AuthenticatedUser user = UserRequestContext.require();
        return success(toDto(authApplicationService.me(user.getUserId())));
    }

    @PostMapping("/change-password")
    public Response<Void> changePassword(@RequestBody AuthChangePasswordRequestDTO request) {
        AuthenticatedUser user = UserRequestContext.require();
        authApplicationService.changePassword(user, request.getOldPassword(), request.getNewPassword(),
                Instant.now());
        return success(null);
    }

    private ResponseEntity<Response<AuthTokenResponseDTO>> tokenResponse(
            AuthApplicationService.AuthTokenResult result) {
        AuthTokenResponseDTO body = new AuthTokenResponseDTO(
                result.accessToken(), result.expiresInSeconds(), toDto(result.account()));
        return ResponseEntity.ok()
                .header(HttpHeaders.SET_COOKIE, refreshCookie(result.refreshToken()).toString())
                .body(success(body));
    }

    private AuthAccountResponseDTO toDto(AuthApplicationService.AccountView account) {
        return new AuthAccountResponseDTO(account.userId(), account.loginName(), account.nickname(),
                account.role() == null ? null : account.role().name());
    }

    private AuthApplicationService.ClientInfo clientInfo(HttpServletRequest request) {
        String deviceName = request.getHeader("X-Device-Name");
        String userAgent = request.getHeader(HttpHeaders.USER_AGENT);
        if (userAgent != null && userAgent.length() > 512) {
            userAgent = userAgent.substring(0, 512);
        }
        return new AuthApplicationService.ClientInfo(deviceName, request.getRemoteAddr(), userAgent);
    }

    /**
     * 项目没有受信代理配置，因此不读取 X-Forwarded-For（客户端可伪造以绕过限流）。
     * 若部署在反向代理后，应在容器/Spring 的可信代理层统一处理。
     */
    private String clientIp(HttpServletRequest request) {
        return request.getRemoteAddr();
    }

    private String readRefreshToken(HttpServletRequest request) {
        Cookie[] cookies = request.getCookies();
        if (cookies == null) {
            return null;
        }
        String name = authProperties.getRefreshCookie().getName();
        for (Cookie cookie : cookies) {
            if (name.equals(cookie.getName())) {
                return cookie.getValue();
            }
        }
        return null;
    }

    private ResponseCookie refreshCookie(String token) {
        return baseCookie(token)
                .maxAge(Duration.ofDays(authProperties.getRefresh().getSlidingDays()))
                .build();
    }

    private ResponseCookie clearRefreshCookie() {
        return baseCookie("").maxAge(0).build();
    }

    private ResponseCookie.ResponseCookieBuilder baseCookie(String value) {
        AuthProperties.RefreshCookie cookie = authProperties.getRefreshCookie();
        return ResponseCookie.from(cookie.getName(), value)
                .httpOnly(true)
                .secure(cookie.isSecure())
                .path(cookie.getPath())
                .sameSite(cookie.getSameSite());
    }

    private <T> Response<T> success(T data) {
        return Response.<T>builder().code("0000").info("成功").data(data).build();
    }
}
