package com.flocier.test.auth;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.flocier.application.agent.auth.AuthApplicationService;
import com.flocier.config.WebCorsConfig;
import com.flocier.trigger.http.auth.AuthenticationFilter;
import com.flocier.types.agent.config.BrowserRelayProperties;
import com.flocier.types.web.config.CorsProperties;
import com.jayway.jsonpath.JsonPath;
import jakarta.servlet.FilterChain;
import org.junit.Assert;
import org.junit.Test;
import org.mockito.Mockito;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.core.Ordered;
import org.springframework.http.HttpHeaders;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.filter.CorsFilter;

import java.util.List;

/**
 * 开发跨源直连后端时，认证过滤器在 MVC 之前直接写 401；前置 CorsFilter 必须让
 * 该错误响应带 ACAO，同时同源请求不被当成 CORS，且 prod 配置不会额外放宽来源。
 */
public class CorsErrorResponseTest {

    private static final String DEV_ORIGIN = "http://localhost:5173";
    private static final String PROD_ORIGIN = "https://app.whatuwish.example";
    private static final String EXTENSION_ORIGIN = "chrome-extension://test";
    private static final String RELAY_PATH = "/api/v1/browser/relay";
    private static final String RELAY_ALIAS_PATH = "/api/agent/browser/relay";

    @Test
    public void devCrossOriginUnauthorizedResponseIncludesCorsHeaders() throws Exception {
        FilterRegistrationBean<CorsFilter> registration = registration(DEV_ORIGIN);
        MockHttpServletRequest request = request("GET", "/api/v1/runtime/sessions");
        request.addHeader(HttpHeaders.ORIGIN, DEV_ORIGIN);
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain controllerChain = new MockFilterChain();

        invoke(registration, request, response, controllerChain);

        Assert.assertEquals(401, response.getStatus());
        Assert.assertEquals(DEV_ORIGIN, response.getHeader(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN));
        Assert.assertEquals("true", response.getHeader(HttpHeaders.ACCESS_CONTROL_ALLOW_CREDENTIALS));
        Assert.assertTrue(response.getHeaders("Vary").stream().anyMatch(value -> value.contains("Origin")));
        String body = response.getContentAsString();
        Assert.assertEquals("UNAUTHENTICATED", JsonPath.read(body, "$.code"));
        Assert.assertEquals("AUTH_REQUIRED", JsonPath.read(body, "$.error.code"));
        Assert.assertNull("未认证请求不应进入控制器", controllerChain.getRequest());
    }

    @Test
    public void sameOriginProtectedRequestStillReachesAuthFilterWithoutCorsHeaders() throws Exception {
        FilterRegistrationBean<CorsFilter> registration = registration(DEV_ORIGIN);
        // 与后端同源（serverPort=8080），不在允许来源白名单里；不得被 CorsFilter 当成跨源拒绝。
        MockHttpServletRequest request = request("GET", "/api/v1/runtime/sessions");
        request.addHeader(HttpHeaders.ORIGIN, "http://localhost:8080");
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain controllerChain = new MockFilterChain();

        invoke(registration, request, response, controllerChain);

        Assert.assertEquals(401, response.getStatus());
        Assert.assertNull(response.getHeader(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN));
        String body = response.getContentAsString();
        Assert.assertEquals("UNAUTHENTICATED", JsonPath.read(body, "$.code"));
        Assert.assertNull(controllerChain.getRequest());
    }

    @Test
    public void sameOriginPublicRequestStillPassesThroughWithoutCorsHeaders() throws Exception {
        FilterRegistrationBean<CorsFilter> registration = registration(DEV_ORIGIN);
        MockHttpServletRequest request = request("GET", "/api/v1/health");
        request.addHeader(HttpHeaders.ORIGIN, "http://localhost:8080");
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain controllerChain = new MockFilterChain();

        invoke(registration, request, response, controllerChain);

        Assert.assertEquals(200, response.getStatus());
        Assert.assertNull(response.getHeader(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN));
        Assert.assertNotNull("同源公开请求必须继续进入后续链路", controllerChain.getRequest());
    }

    @Test
    public void prodConfiguredOriginDoesNotRelaxToDefaultLocalhostSources() throws Exception {
        FilterRegistrationBean<CorsFilter> registration = registration(PROD_ORIGIN);

        // 默认 localhost 来源未出现在 prod 显式白名单中，跨源实际请求应被拒绝且无 ACAO。
        MockHttpServletRequest rejected = request("GET", "/api/v1/runtime/sessions");
        rejected.addHeader(HttpHeaders.ORIGIN, DEV_ORIGIN);
        MockHttpServletResponse rejectedResponse = new MockHttpServletResponse();
        MockFilterChain rejectedChain = new MockFilterChain();
        invoke(registration, rejected, rejectedResponse, rejectedChain);

        Assert.assertEquals(403, rejectedResponse.getStatus());
        Assert.assertNull(rejectedResponse.getHeader(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN));
        Assert.assertNull(rejectedChain.getRequest());

        // 显式配置的 prod 来源仍获得正常的 401 CORS 头。
        MockHttpServletRequest allowed = request("GET", "/api/v1/runtime/sessions");
        allowed.addHeader(HttpHeaders.ORIGIN, PROD_ORIGIN);
        MockHttpServletResponse allowedResponse = new MockHttpServletResponse();
        MockFilterChain allowedChain = new MockFilterChain();
        invoke(registration, allowed, allowedResponse, allowedChain);

        Assert.assertEquals(401, allowedResponse.getStatus());
        Assert.assertEquals(PROD_ORIGIN,
                allowedResponse.getHeader(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN));
        Assert.assertNull(allowedChain.getRequest());
    }

    @Test
    public void corsFilterIsOrderedBeforeAuthenticationAndTraceFilters() {
        FilterRegistrationBean<CorsFilter> registration = registration(DEV_ORIGIN);
        Assert.assertNotNull(registration.getFilter());
        Assert.assertTrue(registration.getOrder() < Ordered.HIGHEST_PRECEDENCE + 10);
        Assert.assertTrue(registration.getOrder() < Ordered.HIGHEST_PRECEDENCE + 20);
    }

    @Test
    public void relayPathWithExtensionOriginSkipsCorsFilterAndReachesDownstream() throws Exception {
        FilterRegistrationBean<CorsFilter> registration = registration(DEV_ORIGIN);
        MockHttpServletRequest request = request("GET", RELAY_PATH);
        request.addHeader(HttpHeaders.ORIGIN, EXTENSION_ORIGIN);
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain controllerChain = new MockFilterChain();

        invoke(registration, request, response, controllerChain);

        Assert.assertNotEquals("relay 握手不得被 CorsFilter 以 403 拦截", 403, response.getStatus());
        Assert.assertFalse("不得返回 Invalid CORS request",
                response.getContentAsString().contains("Invalid CORS request"));
        Assert.assertNull("relay 跳过 CORS 后不应由全局白名单回写 ACAO",
                response.getHeader(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN));
        Assert.assertNotNull("relay 握手必须进入后续链路（认证过滤器/握手拦截器）",
                controllerChain.getRequest());
    }

    @Test
    public void relayAliasPathWithExtensionOriginSkipsCorsFilter() throws Exception {
        FilterRegistrationBean<CorsFilter> registration = registration(DEV_ORIGIN);
        MockHttpServletRequest request = request("GET", RELAY_ALIAS_PATH);
        request.addHeader(HttpHeaders.ORIGIN, EXTENSION_ORIGIN);
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain controllerChain = new MockFilterChain();

        invoke(registration, request, response, controllerChain);

        Assert.assertNotEquals(403, response.getStatus());
        Assert.assertFalse(response.getContentAsString().contains("Invalid CORS request"));
        Assert.assertNull(response.getHeader(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN));
        Assert.assertNotNull("别名路径也必须跳过 CORS 到达下游（由下游决定 404/无 handler）",
                controllerChain.getRequest());
    }

    @Test
    public void configuredRelayPathWithExtensionOriginSkipsCorsFilter() throws Exception {
        CorsProperties corsProperties = new CorsProperties();
        corsProperties.setAllowedOrigins(List.of(DEV_ORIGIN));
        BrowserRelayProperties relayProperties = new BrowserRelayProperties();
        relayProperties.setPath("/custom/browser/relay");
        FilterRegistrationBean<CorsFilter> registration =
                new WebCorsConfig(corsProperties, relayProperties).corsFilterRegistration();

        MockHttpServletRequest request = request("GET", "/custom/browser/relay");
        request.addHeader(HttpHeaders.ORIGIN, EXTENSION_ORIGIN);
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain controllerChain = new MockFilterChain();

        registration.getFilter().doFilter(request, response, controllerChain);

        Assert.assertNotEquals(403, response.getStatus());
        Assert.assertFalse(response.getContentAsString().contains("Invalid CORS request"));
        Assert.assertNotNull("配置的 relay 路径也必须跳过 CORS", controllerChain.getRequest());
    }

    @Test
    public void ordinaryApiWithExtensionOriginIsStillRejectedByCorsFilter() throws Exception {
        FilterRegistrationBean<CorsFilter> registration = registration(DEV_ORIGIN);
        MockHttpServletRequest request = request("GET", "/api/v1/runtime/sessions");
        request.addHeader(HttpHeaders.ORIGIN, EXTENSION_ORIGIN);
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain controllerChain = new MockFilterChain();

        invoke(registration, request, response, controllerChain);

        Assert.assertEquals(403, response.getStatus());
        Assert.assertTrue(response.getContentAsString().contains("Invalid CORS request"));
        Assert.assertNull(response.getHeader(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN));
        Assert.assertNull("普通 API 非白名单 Origin 不得进入下游", controllerChain.getRequest());
    }

    @Test
    public void ordinaryApiPreflightWithExtensionOriginIsStillRejectedByCorsFilter() throws Exception {
        FilterRegistrationBean<CorsFilter> registration = registration(DEV_ORIGIN);
        MockHttpServletRequest request = request("OPTIONS", "/api/v1/runtime/sessions");
        request.addHeader(HttpHeaders.ORIGIN, EXTENSION_ORIGIN);
        request.addHeader(HttpHeaders.ACCESS_CONTROL_REQUEST_METHOD, "GET");
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain controllerChain = new MockFilterChain();

        invoke(registration, request, response, controllerChain);

        Assert.assertEquals(403, response.getStatus());
        Assert.assertNull(response.getHeader(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN));
        Assert.assertNull(controllerChain.getRequest());
    }

    private FilterRegistrationBean<CorsFilter> registration(String allowedOrigin) {
        CorsProperties properties = new CorsProperties();
        properties.setAllowedOrigins(List.of(allowedOrigin));
        return new WebCorsConfig(properties).corsFilterRegistration();
    }

    private MockHttpServletRequest request(String method, String path) {
        MockHttpServletRequest request = new MockHttpServletRequest(method, path);
        request.setScheme("http");
        request.setServerName("localhost");
        request.setServerPort(8080);
        return request;
    }

    private void invoke(FilterRegistrationBean<CorsFilter> registration, MockHttpServletRequest request,
                        MockHttpServletResponse response, MockFilterChain controllerChain) throws Exception {
        AuthenticationFilter authenticationFilter =
                new AuthenticationFilter(Mockito.mock(AuthApplicationService.class), new ObjectMapper());
        FilterChain downstream = (req, res) -> authenticationFilter.doFilter(req, res, controllerChain);
        registration.getFilter().doFilter(request, response, downstream);
    }
}
