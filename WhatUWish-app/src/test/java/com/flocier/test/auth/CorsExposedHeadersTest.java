package com.flocier.test.auth;

import com.flocier.config.WebCorsConfig;
import com.flocier.trigger.http.support.TraceContext;
import com.flocier.types.web.config.CorsProperties;
import jakarta.servlet.FilterChain;
import jakarta.servlet.http.HttpServletResponse;
import org.junit.Assert;
import org.junit.Test;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.http.HttpHeaders;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.filter.CorsFilter;

import java.util.List;

/** 跨源客户端需要读取错误关联头 X-Trace-Id；CORS 必须显式暴露它。 */
public class CorsExposedHeadersTest {

    private static final String ORIGIN = "http://localhost:5173";

    @Test
    public void crossOriginErrorResponseExposesTraceIdHeader() throws Exception {
        CorsProperties properties = new CorsProperties();
        properties.setAllowedOrigins(List.of(ORIGIN));
        FilterRegistrationBean<CorsFilter> registration = new WebCorsConfig(properties).corsFilterRegistration();

        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/v1/runtime-events/sessions/missing");
        request.setScheme("http");
        request.setServerName("localhost");
        request.setServerPort(8080);
        request.addHeader(HttpHeaders.ORIGIN, ORIGIN);
        MockHttpServletResponse response = new MockHttpServletResponse();
        FilterChain downstream = (req, res) -> {
            HttpServletResponse http = (HttpServletResponse) res;
            http.setStatus(404);
            http.setContentType("application/json");
            http.setHeader(TraceContext.HEADER_NAME, "trace-cors-1");
            http.getWriter().write("{\"code\":\"404\"}");
        };

        registration.getFilter().doFilter(request, response, downstream);

        Assert.assertEquals(404, response.getStatus());
        Assert.assertEquals(ORIGIN, response.getHeader(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN));
        String exposed = response.getHeader(HttpHeaders.ACCESS_CONTROL_EXPOSE_HEADERS);
        Assert.assertNotNull(exposed);
        Assert.assertTrue("必须暴露 X-Trace-Id 供跨源错误关联", exposed.contains(TraceContext.HEADER_NAME));
        Assert.assertEquals("trace-cors-1", response.getHeader(TraceContext.HEADER_NAME));
    }
}
