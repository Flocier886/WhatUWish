package com.flocier.test.auth;

import com.flocier.application.agent.auth.AuthApplicationService;
import com.flocier.application.agent.auth.JwtTokenService;
import com.flocier.application.agent.auth.PasswordPolicy;
import com.flocier.application.agent.auth.RefreshTokenRevocationService;
import com.flocier.application.agent.auth.RefreshTokenService;
import com.flocier.domain.user.model.entity.UserAccount;
import com.flocier.test.auth.support.InMemoryUserAccountRepository;
import com.flocier.test.auth.support.InMemoryUserAuthSessionRepository;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.config.AuthProperties;
import com.flocier.types.auth.exception.AuthValidationException;
import com.flocier.types.auth.exception.AuthenticationException;
import com.flocier.types.auth.exception.PasswordPolicyException;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.time.Instant;

public class AuthApplicationServiceTest {

    private static final String SECRET = "0123456789abcdef0123456789abcdef";
    private static final String PASSWORD = "correct-horse-1";
    private static final Instant NOW = Instant.now();

    private final InMemoryUserAccountRepository accountRepository = new InMemoryUserAccountRepository();
    private final InMemoryUserAuthSessionRepository sessionRepository = new InMemoryUserAuthSessionRepository();
    private final AuthProperties authProperties = new AuthProperties();
    private PasswordPolicy passwordPolicy;
    private RefreshTokenService refreshTokenService;
    private ToggleableJwtTokenService jwtTokenService;
    private AuthApplicationService service;

    @Before
    public void setUp() {
        authProperties.getJwt().setSecret(SECRET);
        authProperties.afterPropertiesSet();
        passwordPolicy = new PasswordPolicy();
        jwtTokenService = new ToggleableJwtTokenService(authProperties);
        refreshTokenService = new RefreshTokenService(sessionRepository, authProperties,
                new RefreshTokenRevocationService(sessionRepository));
        service = new AuthApplicationService(accountRepository, sessionRepository,
                refreshTokenService, jwtTokenService, passwordPolicy, authProperties);
    }

    @Test
    public void shouldRegisterAndIssueWorkingTokenPair() {
        AuthApplicationService.AuthTokenResult result = service.register(
                "  Alice ", PASSWORD, "Alice", client(), NOW);

        Assert.assertEquals("alice", result.account().loginName());
        Assert.assertEquals(UserRole.USER, result.account().role());
        UserAccount saved = accountRepository.findByLoginName("alice").orElseThrow();
        Assert.assertNotEquals(PASSWORD, saved.getPasswordHash());
        Assert.assertTrue(passwordPolicy.matches(PASSWORD, saved.getPasswordHash()));

        AuthenticatedUser verified = jwtTokenService.verify(result.accessToken());
        Assert.assertEquals(saved.getUserId(), verified.getUserId());
        Assert.assertEquals(1, sessionRepository.countActive(saved.getUserId()));
    }

    @Test
    public void shouldRejectDuplicateLoginNameIgnoringCase() {
        service.register("Alice", PASSWORD, "Alice", client(), NOW);

        AuthValidationException error = Assert.assertThrows(AuthValidationException.class,
                () -> service.register(" ALICE ", PASSWORD, "Alice2", client(), NOW));
        Assert.assertEquals("LOGIN_NAME_EXISTS", error.getCode());
    }

    @Test
    public void shouldRejectWeakPasswordOnRegistration() {
        PasswordPolicyException error = Assert.assertThrows(PasswordPolicyException.class,
                () -> service.register("bob", "short", "Bob", client(), NOW));
        Assert.assertEquals("PASSWORD_TOO_SHORT", error.getCode());
    }

    @Test
    public void shouldRejectDigitsOnlyPasswordOnRegistration() {
        PasswordPolicyException error = Assert.assertThrows(PasswordPolicyException.class,
                () -> service.register("bob", "12345678", "Bob", client(), NOW));
        Assert.assertEquals("PASSWORD_MISSING_LETTER", error.getCode());
        Assert.assertEquals("密码还需包含至少一个英文字母", error.getMessage());
        Assert.assertTrue(accountRepository.findByLoginName("bob").isEmpty());
    }

    @Test
    public void shouldRejectLettersOnlyPasswordOnRegistration() {
        PasswordPolicyException error = Assert.assertThrows(PasswordPolicyException.class,
                () -> service.register("bob", "abcdefgh", "Bob", client(), NOW));
        Assert.assertEquals("PASSWORD_MISSING_DIGIT", error.getCode());
        Assert.assertEquals("密码还需包含至少一个数字", error.getMessage());
        Assert.assertTrue(accountRepository.findByLoginName("bob").isEmpty());
    }

    @Test
    public void shouldRejectPasswordMissingBothDigitAndLetterOnRegistration() {
        PasswordPolicyException error = Assert.assertThrows(PasswordPolicyException.class,
                () -> service.register("bob", "!!!!!!!!", "Bob", client(), NOW));
        Assert.assertEquals("PASSWORD_COMPLEXITY", error.getCode());
        Assert.assertEquals("密码需同时包含数字和英文字母", error.getMessage());
        Assert.assertTrue(accountRepository.findByLoginName("bob").isEmpty());
    }

    @Test
    public void shouldRejectRegistrationWhenDisabled() {
        authProperties.getRegistration().setEnabled(false);

        AuthValidationException error = Assert.assertThrows(AuthValidationException.class,
                () -> service.register("bob", PASSWORD, "Bob", client(), NOW));
        Assert.assertEquals("REGISTRATION_DISABLED", error.getCode());
    }

    @Test
    public void shouldLoginAndRecordLastLogin() {
        service.register("alice", PASSWORD, "Alice", client(), NOW);
        Instant loginAt = NOW.plusSeconds(60);

        AuthApplicationService.AuthTokenResult result = service.login(" ALICE ", PASSWORD, client(), loginAt);

        Assert.assertEquals("alice", result.account().loginName());
        Assert.assertEquals(loginAt, accountRepository.findByLoginName("alice").orElseThrow().getLastLoginAt());
    }

    @Test
    public void shouldUseSameFailureForUnknownAccountAndWrongPassword() {
        service.register("alice", PASSWORD, "Alice", client(), NOW);

        AuthenticationException unknown = Assert.assertThrows(AuthenticationException.class,
                () -> service.login("nobody", PASSWORD, client(), NOW));
        AuthenticationException wrong = Assert.assertThrows(AuthenticationException.class,
                () -> service.login("alice", "wrong-password", client(), NOW));

        Assert.assertEquals("LOGIN_FAILED", unknown.getCode());
        Assert.assertEquals("LOGIN_FAILED", wrong.getCode());
        Assert.assertEquals(unknown.getMessage(), wrong.getMessage());
    }

    @Test
    public void shouldRejectDisabledAccountOnLogin() {
        service.register("alice", PASSWORD, "Alice", client(), NOW);
        accountRepository.findByLoginName("alice").orElseThrow().disable(NOW);

        AuthenticationException error = Assert.assertThrows(AuthenticationException.class,
                () -> service.login("alice", PASSWORD, client(), NOW));
        Assert.assertEquals("LOGIN_FAILED", error.getCode());
    }

    @Test
    public void shouldRefreshAndRotateToken() {
        AuthApplicationService.AuthTokenResult registered = service.register("alice", PASSWORD, "Alice", client(), NOW);
        Instant refreshAt = NOW;

        AuthApplicationService.AuthTokenResult refreshed = service.refresh(registered.refreshToken(), client(), refreshAt);

        Assert.assertNotEquals(registered.refreshToken(), refreshed.refreshToken());
        Assert.assertEquals("alice", refreshed.account().loginName());
        Assert.assertEquals(registered.account().userId(),
                jwtTokenService.verify(refreshed.accessToken()).getUserId());
        AuthenticationException replay = Assert.assertThrows(AuthenticationException.class,
                () -> service.refresh(registered.refreshToken(), client(), refreshAt.plusSeconds(1)));
        // 方案 A：上一代令牌被顺序重放时返回 REUSED 并吊销会话链，而不是静默 INVALID。
        Assert.assertEquals("REFRESH_TOKEN_REUSED", replay.getCode());
        Assert.assertTrue(sessionRepository.findBySessionId(
                jwtTokenService.verify(refreshed.accessToken()).getSessionId()).orElseThrow().isRevoked());
    }

    @Test
    public void shouldRevokeSessionWhenAccountDisabledBeforeRefresh() {
        AuthApplicationService.AuthTokenResult registered = service.register("alice", PASSWORD, "Alice", client(), NOW);
        accountRepository.findByLoginName("alice").orElseThrow().disable(NOW.plusSeconds(10));

        AuthenticationException error = Assert.assertThrows(AuthenticationException.class,
                () -> service.refresh(registered.refreshToken(), client(), NOW.plusSeconds(20)));
        Assert.assertEquals("SESSION_REVOKED", error.getCode());
        Assert.assertEquals(0, sessionRepository.countActive(registered.account().userId()));
        // 吊销按 sessionId 落在该会话上；账号不可用分支不能只抛异常。
        String sessionId = jwtTokenService.verify(registered.accessToken()).getSessionId();
        Assert.assertTrue(sessionRepository.findBySessionId(sessionId).orElseThrow().isRevoked());
        Assert.assertNotNull(sessionRepository.findBySessionId(sessionId).orElseThrow().getRevokedAt());
    }

    @Test
    public void shouldLogoutCurrentAndAllSessions() {
        AuthApplicationService.AuthTokenResult first = service.register("alice", PASSWORD, "Alice", client(), NOW);
        AuthApplicationService.AuthTokenResult second = service.login("alice", PASSWORD, client(), NOW.plusSeconds(1));

        service.logout(first.refreshToken(), NOW.plusSeconds(2));
        Assert.assertEquals(1, sessionRepository.countActive(first.account().userId()));

        service.logoutAll(jwtTokenService.verify(second.accessToken()), NOW.plusSeconds(3));
        Assert.assertEquals(0, sessionRepository.countActive(first.account().userId()));
    }

    @Test
    public void shouldReadCurrentAccount() {
        AuthApplicationService.AuthTokenResult registered = service.register("alice", PASSWORD, "Alice", client(), NOW);

        AuthApplicationService.AccountView view = service.me(registered.account().userId());

        Assert.assertEquals("alice", view.loginName());
        Assert.assertEquals("Alice", view.nickname());
        Assert.assertEquals(UserRole.USER, view.role());
        Assert.assertEquals("UNAUTHENTICATED", Assert.assertThrows(AuthenticationException.class,
                () -> service.me("missing-user")).getCode());
    }

    @Test
    public void shouldChangePasswordAndRevokeOtherSessions() {
        AuthApplicationService.AuthTokenResult first = service.register("alice", PASSWORD, "Alice", client(), NOW);
        AuthApplicationService.AuthTokenResult second = service.login("alice", PASSWORD, client(), NOW.plusSeconds(1));
        AuthenticatedUser current = jwtTokenService.verify(first.accessToken());

        service.changePassword(current, PASSWORD, "new-secret-123", NOW.plusSeconds(2));

        UserAccount account = accountRepository.findByLoginName("alice").orElseThrow();
        Assert.assertTrue(passwordPolicy.matches("new-secret-123", account.getPasswordHash()));
        Assert.assertFalse(passwordPolicy.matches(PASSWORD, account.getPasswordHash()));
        Assert.assertTrue(sessionRepository.findBySessionId(current.getSessionId()).orElseThrow().isActive(NOW.plusSeconds(3)));
        // second 会话被吊销：再次刷新会被拒绝。
        Assert.assertEquals("SESSION_REVOKED", Assert.assertThrows(AuthenticationException.class,
                () -> service.refresh(second.refreshToken(), client(), NOW.plusSeconds(3))).getCode());
    }

    @Test
    public void shouldRejectWrongOldPasswordOrInvalidNewPassword() {
        AuthApplicationService.AuthTokenResult registered = service.register("alice", PASSWORD, "Alice", client(), NOW);
        AuthenticatedUser current = jwtTokenService.verify(registered.accessToken());

        AuthValidationException wrongOld = Assert.assertThrows(AuthValidationException.class,
                () -> service.changePassword(current, "wrong", "new-secret-123", NOW));
        Assert.assertEquals("OLD_PASSWORD_INCORRECT", wrongOld.getCode());

        PasswordPolicyException weakNew = Assert.assertThrows(PasswordPolicyException.class,
                () -> service.changePassword(current, PASSWORD, "short", NOW));
        Assert.assertEquals("PASSWORD_TOO_SHORT", weakNew.getCode());

        PasswordPolicyException digitsOnly = Assert.assertThrows(PasswordPolicyException.class,
                () -> service.changePassword(current, PASSWORD, "12345678", NOW));
        Assert.assertEquals("PASSWORD_MISSING_LETTER", digitsOnly.getCode());
        Assert.assertEquals("密码还需包含至少一个英文字母", digitsOnly.getMessage());

        PasswordPolicyException lettersOnly = Assert.assertThrows(PasswordPolicyException.class,
                () -> service.changePassword(current, PASSWORD, "abcdefgh", NOW));
        Assert.assertEquals("PASSWORD_MISSING_DIGIT", lettersOnly.getCode());
        Assert.assertEquals("密码还需包含至少一个数字", lettersOnly.getMessage());

        PasswordPolicyException missingBoth = Assert.assertThrows(PasswordPolicyException.class,
                () -> service.changePassword(current, PASSWORD, "!!!!!!!!", NOW));
        Assert.assertEquals("PASSWORD_COMPLEXITY", missingBoth.getCode());
        Assert.assertEquals("密码需同时包含数字和英文字母", missingBoth.getMessage());

        // 校验失败不得改动原密码哈希。
        UserAccount account = accountRepository.findByLoginName("alice").orElseThrow();
        Assert.assertTrue(passwordPolicy.matches(PASSWORD, account.getPasswordHash()));
    }

    @Test
    public void shouldAllowLoginWithLegacyWeakPasswordWithoutForcingChange() {
        // 存量弱密码账号（纯数字）可继续登录，不因新复杂度规则被阻断。
        String legacyPassword = "12345678";
        accountRepository.insert(UserAccount.builder()
                .userId("legacy-user")
                .loginName("legacy")
                .passwordHash(passwordPolicy.encode(legacyPassword))
                .nickname("Legacy")
                .role(UserRole.USER)
                .status(com.flocier.domain.user.model.enums.UserAccountStatus.ENABLED)
                .deleted(false)
                .createdAt(NOW)
                .updatedAt(NOW)
                .build());

        AuthApplicationService.AuthTokenResult result = service.login("legacy", legacyPassword, client(), NOW);

        Assert.assertEquals("legacy", result.account().loginName());
        UserAccount saved = accountRepository.findByLoginName("legacy").orElseThrow();
        Assert.assertTrue("登录不得强制改密或改写密码哈希",
                passwordPolicy.matches(legacyPassword, saved.getPasswordHash()));
        Assert.assertEquals("Legacy", saved.getNickname());
    }

    @Test
    public void shouldVerifyAccessTokenAgainstActiveSession() {
        AuthApplicationService.AuthTokenResult registered = service.register("alice", PASSWORD, "Alice", client(), NOW);

        AuthenticatedUser verified = service.verifyAccessToken(registered.accessToken());

        Assert.assertEquals(registered.account().userId(), verified.getUserId());
        Assert.assertNotNull(verified.getSessionId());
    }

    @Test
    public void shouldRejectAccessTokenAfterLogoutAll() {
        AuthApplicationService.AuthTokenResult registered = service.register("alice", PASSWORD, "Alice", client(), NOW);
        AuthenticatedUser current = service.verifyAccessToken(registered.accessToken());

        service.logoutAll(current, NOW.plusSeconds(1));

        AuthenticationException error = Assert.assertThrows(AuthenticationException.class,
                () -> service.verifyAccessToken(registered.accessToken()));
        Assert.assertEquals("TOKEN_INVALID", error.getCode());
    }

    @Test
    public void shouldRejectAccessTokenAfterAccountDisabled() {
        AuthApplicationService.AuthTokenResult registered = service.register("alice", PASSWORD, "Alice", client(), NOW);
        accountRepository.findByLoginName("alice").orElseThrow().disable(NOW.plusSeconds(1));

        AuthenticationException error = Assert.assertThrows(AuthenticationException.class,
                () -> service.verifyAccessToken(registered.accessToken()));
        Assert.assertEquals("TOKEN_INVALID", error.getCode());
    }

    @Test
    public void shouldRejectAccessTokenAfterSessionRevoked() {
        AuthApplicationService.AuthTokenResult registered = service.register("alice", PASSWORD, "Alice", client(), NOW);

        service.logout(registered.refreshToken(), NOW.plusSeconds(1));

        Assert.assertEquals("TOKEN_INVALID", Assert.assertThrows(AuthenticationException.class,
                () -> service.verifyAccessToken(registered.accessToken())).getCode());
    }

    @Test
    public void shouldRejectAccessTokenWithoutServerSession() {
        // 合法签名但没有对应服务端会话（例如历史/伪造令牌）不得放行。
        String orphanToken = jwtTokenService.issueAccessToken("alice", "missing-session", UserRole.USER, NOW);
        accountRepository.insert(UserAccount.builder()
                .userId("alice").loginName("alice").passwordHash("x").nickname("Alice")
                .role(UserRole.USER).status(com.flocier.domain.user.model.enums.UserAccountStatus.ENABLED)
                .deleted(false).createdAt(NOW).updatedAt(NOW).build());

        Assert.assertEquals("TOKEN_INVALID", Assert.assertThrows(AuthenticationException.class,
                () -> service.verifyAccessToken(orphanToken)).getCode());
    }

    @Test
    public void passwordChangeShouldInvalidateOtherSessionsAccessTokens() {
        AuthApplicationService.AuthTokenResult first = service.register("alice", PASSWORD, "Alice", client(), NOW);
        AuthApplicationService.AuthTokenResult second = service.login("alice", PASSWORD, client(), NOW.plusSeconds(1));
        AuthenticatedUser current = service.verifyAccessToken(first.accessToken());

        service.changePassword(current, PASSWORD, "new-secret-123", NOW.plusSeconds(2));

        // 当前会话保持可用；其他设备的旧 access token 立即失效。
        Assert.assertEquals(first.account().userId(), service.verifyAccessToken(first.accessToken()).getUserId());
        Assert.assertEquals("TOKEN_INVALID", Assert.assertThrows(AuthenticationException.class,
                () -> service.verifyAccessToken(second.accessToken())).getCode());
    }

    @Test
    public void shouldCompensateRotationWhenJwtIssueFailsAndKeepOldRefreshTokenRetryable() {
        AuthApplicationService.AuthTokenResult registered =
                service.register("alice", PASSWORD, "Alice", client(), NOW);
        String oldRefreshToken = registered.refreshToken();
        String sessionId = jwtTokenService.verify(registered.accessToken()).getSessionId();

        jwtTokenService.failNextIssue = true;
        ResponseStatusException error = Assert.assertThrows(ResponseStatusException.class,
                () -> service.refresh(oldRefreshToken, client(), NOW));

        Assert.assertEquals(HttpStatus.SERVICE_UNAVAILABLE, error.getStatusCode());
        Assert.assertFalse("补偿成功后不得吊销会话",
                sessionRepository.findBySessionId(sessionId).orElseThrow().isRevoked());
        Assert.assertEquals("旧令牌摘要应恢复为当前摘要",
                refreshTokenService.hash(oldRefreshToken),
                sessionRepository.findBySessionId(sessionId).orElseThrow().getRefreshTokenHash());

        // 旧 refresh token 重试成功，而不是在下次刷新时被判定为重放。
        AuthApplicationService.AuthTokenResult retried =
                service.refresh(oldRefreshToken, client(), NOW);
        Assert.assertNotEquals(oldRefreshToken, retried.refreshToken());
        Assert.assertEquals(registered.account().userId(),
                jwtTokenService.verify(retried.accessToken()).getUserId());

        // 修复不得削弱 D-081 方案 A：成功轮换后重放上一代仍返回 REUSED 并吊销会话。
        AuthenticationException replay = Assert.assertThrows(AuthenticationException.class,
                () -> service.refresh(oldRefreshToken, client(), NOW.plusSeconds(1)));
        Assert.assertEquals("REFRESH_TOKEN_REUSED", replay.getCode());
        Assert.assertTrue(sessionRepository.findBySessionId(sessionId).orElseThrow().isRevoked());
    }

    @Test
    public void shouldFailClosedWhenCompensationFindsSessionAlreadyRevoked() {
        AuthApplicationService.AuthTokenResult registered =
                service.register("alice", PASSWORD, "Alice", client(), NOW);
        String sessionId = jwtTokenService.verify(registered.accessToken()).getSessionId();

        jwtTokenService.failNextIssue = true;
        jwtTokenService.beforeFailure = () -> sessionRepository.revokeBySessionId(sessionId, NOW);
        AuthenticationException error = Assert.assertThrows(AuthenticationException.class,
                () -> service.refresh(registered.refreshToken(), client(), NOW));

        Assert.assertEquals("SESSION_REVOKED", error.getCode());
        Assert.assertTrue("并发吊销已提交时不得复活会话",
                sessionRepository.findBySessionId(sessionId).orElseThrow().isRevoked());
        // 旧令牌之后得到 SESSION_REVOKED，而不是被误判为 REFRESH_TOKEN_REUSED。
        AuthenticationException next = Assert.assertThrows(AuthenticationException.class,
                () -> service.refresh(registered.refreshToken(), client(), NOW.plusSeconds(1)));
        Assert.assertEquals("SESSION_REVOKED", next.getCode());
    }

    /** 可确定性模拟 JWT 签发失败，并允许在失败前注入并发状态变化。 */
    private static class ToggleableJwtTokenService extends JwtTokenService {
        private boolean failNextIssue;
        private Runnable beforeFailure = () -> { };

        ToggleableJwtTokenService(AuthProperties properties) {
            super(properties);
        }

        @Override
        public String issueAccessToken(String userId, String sessionId, UserRole role, Instant issuedAt) {
            if (failNextIssue) {
                failNextIssue = false;
                beforeFailure.run();
                throw new IllegalStateException("simulated JWT signing failure");
            }
            return super.issueAccessToken(userId, sessionId, role, issuedAt);
        }
    }

    private AuthApplicationService.ClientInfo client() {
        return new AuthApplicationService.ClientInfo("JUnit", "127.0.0.1", "test-agent");
    }

}
