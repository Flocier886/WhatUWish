package com.flocier.test.auth;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.flocier.application.agent.auth.JwtTokenService;
import com.flocier.trigger.http.auth.AuthenticationFilter;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.config.AuthProperties;
import jakarta.servlet.FilterChain;
import org.junit.After;
import org.junit.Assert;
import org.junit.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.time.Instant;
import java.util.concurrent.atomic.AtomicReference;

public class AuthenticationFilterTest {

    private final AuthProperties properties = properties();
    private final JwtTokenService jwt = new JwtTokenService(properties);
    private final AuthenticationFilter filter = new AuthenticationFilter(jwt, new ObjectMapper());

    @After
    public void cleanup() {
        UserRequestContext.clear();
    }

    @Test
    public void shouldAllowPublicPathsWithoutToken() throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("POST", "/api/auth/login");
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain chain = new MockFilterChain();

        filter.doFilter(request, response, chain);

        Assert.assertNotNull("chain must be invoked", chain.getRequest());
        Assert.assertEquals(200, response.getStatus());
        Assert.assertNull(UserRequestContext.current());
    }

    @Test
    public void shouldRejectMissingTokenWith401() throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/v1/runtime/sessions");
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain chain = new MockFilterChain();

        filter.doFilter(request, response, chain);

        Assert.assertEquals(401, response.getStatus());
        Assert.assertTrue(response.getContentAsString().contains("UNAUTHENTICATED"));
        Assert.assertNull(chain.getRequest());
    }

    @Test
    public void shouldRejectInvalidTokenWith401() throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/v1/runtime/sessions");
        request.addHeader(HttpHeaders.AUTHORIZATION, "Bearer not-a-token");
        MockHttpServletResponse response = new MockHttpServletResponse();

        filter.doFilter(request, response, new MockFilterChain());

        Assert.assertEquals(401, response.getStatus());
        Assert.assertTrue(response.getContentAsString().contains("TOKEN_INVALID"));
    }

    @Test
    public void shouldBindIdentityDuringChainAndClearAfterwards() throws Exception {
        String token = jwt.issueAccessToken("user-a", "session-1", UserRole.USER, Instant.now());
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/v1/runtime/sessions");
        request.addHeader(HttpHeaders.AUTHORIZATION, "Bearer " + token);
        MockHttpServletResponse response = new MockHttpServletResponse();
        AtomicReference<AuthenticatedUser> observed = new AtomicReference<>();

        FilterChain chain = (req, res) -> observed.set(UserRequestContext.current());
        filter.doFilter(request, response, chain);

        Assert.assertNotNull(observed.get());
        Assert.assertEquals("user-a", observed.get().getUserId());
        Assert.assertNull(UserRequestContext.current());
    }

    @Test
    public void shouldRejectNormalUserOnAdminPath() throws Exception {
        String token = jwt.issueAccessToken("user-a", "session-1", UserRole.USER, Instant.now());
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/v1/admin/ai-client-rag-order/query-all");
        request.addHeader(HttpHeaders.AUTHORIZATION, "Bearer " + token);
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain chain = new MockFilterChain();

        filter.doFilter(request, response, chain);

        Assert.assertEquals(403, response.getStatus());
        Assert.assertTrue(response.getContentAsString().contains("ADMIN_REQUIRED"));
        Assert.assertNull(chain.getRequest());
    }

    @Test
    public void shouldAllowAdminOnAdminPath() throws Exception {
        String token = jwt.issueAccessToken("admin", "session-2", UserRole.ADMIN, Instant.now());
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/v1/admin/ai-client-rag-order/query-all");
        request.addHeader(HttpHeaders.AUTHORIZATION, "Bearer " + token);
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain chain = new MockFilterChain();

        filter.doFilter(request, response, chain);

        Assert.assertNotNull(chain.getRequest());
        Assert.assertEquals(200, response.getStatus());
    }

    @Test
    public void shouldSkipPreflightRequests() throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("OPTIONS", "/api/v1/runtime/sessions");
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain chain = new MockFilterChain();

        filter.doFilter(request, response, chain);

        Assert.assertNotNull(chain.getRequest());
        Assert.assertEquals(200, response.getStatus());
    }

    private static AuthProperties properties() {
        AuthProperties properties = new AuthProperties();
        properties.getJwt().setSecret("0123456789abcdef0123456789abcdef");
        properties.afterPropertiesSet();
        return properties;
    }
}
