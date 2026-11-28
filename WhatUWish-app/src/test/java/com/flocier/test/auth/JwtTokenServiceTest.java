package com.flocier.test.auth;

import com.auth0.jwt.JWT;
import com.auth0.jwt.algorithms.Algorithm;
import com.flocier.application.agent.auth.JwtTokenService;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.config.AuthProperties;
import com.flocier.types.auth.exception.AuthenticationException;
import org.junit.Assert;
import org.junit.Test;

import java.time.Instant;
import java.util.Date;

public class JwtTokenServiceTest {

    private static final String SECRET = "0123456789abcdef0123456789abcdef";
    private static final Instant NOW = Instant.now();

    private JwtTokenService service() {
        AuthProperties properties = new AuthProperties();
        properties.getJwt().setSecret(SECRET);
        properties.afterPropertiesSet();
        return new JwtTokenService(properties);
    }

    @Test
    public void shouldIssueAndVerifyValidAccessToken() {
        JwtTokenService service = service();

        String token = service.issueAccessToken("user-a", "session-1", UserRole.ADMIN, NOW);
        AuthenticatedUser user = service.verify(token);

        Assert.assertEquals("user-a", user.getUserId());
        Assert.assertEquals("session-1", user.getSessionId());
        Assert.assertEquals(UserRole.ADMIN, user.getRole());
        Assert.assertEquals(900, service.accessTokenTtlSeconds());
    }

    @Test
    public void shouldRejectExpiredToken() {
        JwtTokenService service = service();
        String token = service.issueAccessToken("user-a", "session-1", UserRole.USER, NOW.minusSeconds(1000));

        AuthenticationException error = Assert.assertThrows(AuthenticationException.class, () -> service.verify(token));
        Assert.assertEquals("TOKEN_EXPIRED", error.getCode());
    }

    @Test
    public void shouldRejectForgedSignature() {
        JwtTokenService service = service();
        String forged = JWT.create()
                .withIssuer("WhatUWish")
                .withSubject("user-a")
                .withClaim(JwtTokenService.CLAIM_SESSION_ID, "session-1")
                .withClaim(JwtTokenService.CLAIM_ROLE, "ADMIN")
                .withClaim(JwtTokenService.CLAIM_TOKEN_TYPE, JwtTokenService.TOKEN_TYPE_ACCESS)
                .withIssuedAt(Date.from(NOW))
                .withExpiresAt(Date.from(NOW.plusSeconds(900)))
                .sign(Algorithm.HMAC256("another-secret-another-secret-1234"));

        AuthenticationException error = Assert.assertThrows(AuthenticationException.class, () -> service.verify(forged));
        Assert.assertEquals("TOKEN_INVALID", error.getCode());
    }

    @Test
    public void shouldRejectWrongIssuerOrTokenType() {
        JwtTokenService service = service();
        String wrongIssuer = JWT.create()
                .withIssuer("OtherIssuer")
                .withSubject("user-a")
                .withClaim(JwtTokenService.CLAIM_TOKEN_TYPE, JwtTokenService.TOKEN_TYPE_ACCESS)
                .withIssuedAt(Date.from(NOW))
                .withExpiresAt(Date.from(NOW.plusSeconds(900)))
                .sign(Algorithm.HMAC256(SECRET));
        String wrongType = JWT.create()
                .withIssuer("WhatUWish")
                .withSubject("user-a")
                .withClaim(JwtTokenService.CLAIM_TOKEN_TYPE, "refresh")
                .withIssuedAt(Date.from(NOW))
                .withExpiresAt(Date.from(NOW.plusSeconds(900)))
                .sign(Algorithm.HMAC256(SECRET));

        Assert.assertEquals("TOKEN_INVALID",
                Assert.assertThrows(AuthenticationException.class, () -> service.verify(wrongIssuer)).getCode());
        Assert.assertEquals("TOKEN_INVALID",
                Assert.assertThrows(AuthenticationException.class, () -> service.verify(wrongType)).getCode());
    }

    @Test
    public void shouldRejectBlankToken() {
        AuthenticationException error = Assert.assertThrows(AuthenticationException.class, () -> service().verify(" "));
        Assert.assertEquals("TOKEN_MISSING", error.getCode());
    }
}
