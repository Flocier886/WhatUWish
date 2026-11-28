package com.flocier.application.agent.auth;

import com.auth0.jwt.JWT;
import com.auth0.jwt.algorithms.Algorithm;
import com.auth0.jwt.exceptions.JWTVerificationException;
import com.auth0.jwt.exceptions.TokenExpiredException;
import com.auth0.jwt.interfaces.DecodedJWT;
import com.auth0.jwt.interfaces.JWTVerifier;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.config.AuthProperties;
import com.flocier.types.auth.exception.AuthenticationException;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.time.Instant;
import java.util.Date;

/**
 * 访问令牌签发与校验。令牌只携带身份事实（用户、刷新会话、角色、类型），
 * 不携带昵称、密码等资料；任何校验失败都统一抛 401。
 */
@Service
public class JwtTokenService {

    public static final String CLAIM_SESSION_ID = "sid";
    public static final String CLAIM_ROLE = "role";
    public static final String CLAIM_TOKEN_TYPE = "token_type";
    public static final String TOKEN_TYPE_ACCESS = "access";

    private final AuthProperties authProperties;
    private final Algorithm algorithm;
    private final JWTVerifier verifier;

    public JwtTokenService(AuthProperties authProperties) {
        this.authProperties = authProperties;
        String secret = authProperties.getJwt().getSecret();
        if (!StringUtils.hasText(secret)) {
            throw new IllegalStateException("auth.jwt.secret 未配置，无法签发访问令牌");
        }
        this.algorithm = Algorithm.HMAC256(secret);
        this.verifier = JWT.require(algorithm)
                .withIssuer(authProperties.getJwt().getIssuer())
                .withClaim(CLAIM_TOKEN_TYPE, TOKEN_TYPE_ACCESS)
                .build();
    }

    public String issueAccessToken(AuthenticatedUser user, Instant issuedAt) {
        return issueAccessToken(user.getUserId(), user.getSessionId(), user.getRole(), issuedAt);
    }

    public String issueAccessToken(String userId, String sessionId, UserRole role, Instant issuedAt) {
        if (!StringUtils.hasText(userId)) {
            throw new IllegalArgumentException("userId must not be blank");
        }
        Instant expiresAt = issuedAt.plusSeconds(authProperties.getJwt().getAccessTokenTtlSeconds());
        com.auth0.jwt.JWTCreator.Builder builder = JWT.create()
                .withIssuer(authProperties.getJwt().getIssuer())
                .withSubject(userId)
                .withClaim(CLAIM_ROLE, (role == null ? UserRole.USER : role).name())
                .withClaim(CLAIM_TOKEN_TYPE, TOKEN_TYPE_ACCESS)
                .withIssuedAt(Date.from(issuedAt))
                .withExpiresAt(Date.from(expiresAt));
        if (StringUtils.hasText(sessionId)) {
            builder.withClaim(CLAIM_SESSION_ID, sessionId);
        }
        return builder.sign(algorithm);
    }

    public AuthenticatedUser verify(String token) {
        if (!StringUtils.hasText(token)) {
            throw new AuthenticationException("TOKEN_MISSING", "缺少访问令牌");
        }
        DecodedJWT decoded;
        try {
            decoded = verifier.verify(token);
        } catch (TokenExpiredException expired) {
            throw new AuthenticationException("TOKEN_EXPIRED", "访问令牌已过期");
        } catch (JWTVerificationException invalid) {
            throw new AuthenticationException("TOKEN_INVALID", "访问令牌无效");
        }
        String userId = decoded.getSubject();
        if (!StringUtils.hasText(userId)) {
            throw new AuthenticationException("TOKEN_INVALID", "访问令牌无效");
        }
        String sessionId = decoded.getClaim(CLAIM_SESSION_ID).asString();
        String roleClaim = decoded.getClaim(CLAIM_ROLE).asString();
        return new AuthenticatedUser(userId, sessionId, UserRole.fromClaim(roleClaim));
    }

    public long accessTokenTtlSeconds() {
        return authProperties.getJwt().getAccessTokenTtlSeconds();
    }
}
