package com.flocier.test.api;

import com.flocier.trigger.http.support.TraceContext;
import com.flocier.trigger.http.support.TraceIdFilter;
import jakarta.servlet.DispatcherType;
import org.junit.After;
import org.junit.Assert;
import org.junit.Test;
import org.slf4j.MDC;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.util.concurrent.atomic.AtomicReference;

public class TraceIdFilterTest {

    private final TraceIdFilter filter = new TraceIdFilter();

    @After
    public void cleanup() {
        MDC.clear();
    }

    @Test
    public void shouldReuseSanitizedRequestIdAndClearAfterChain() throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/v1/runtime-events/sessions");
        request.addHeader(TraceContext.REQUEST_ID_HEADER, "client.trace_1");
        MockHttpServletResponse response = new MockHttpServletResponse();
        AtomicReference<String> traceInChain = new AtomicReference<>();

        filter.doFilter(request, response, (req, res) -> traceInChain.set(MDC.get(TraceContext.MDC_KEY)));

        Assert.assertEquals("client.trace_1", traceInChain.get());
        Assert.assertEquals("client.trace_1", response.getHeader(TraceContext.HEADER_NAME));
        Assert.assertEquals("client.trace_1", request.getAttribute(TraceContext.ATTRIBUTE_NAME));
        Assert.assertNull(MDC.get(TraceContext.MDC_KEY));
    }

    @Test
    public void shouldGenerateWhenRequestIdIsUnsafe() throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/v1/runtime-events/sessions");
        request.addHeader(TraceContext.REQUEST_ID_HEADER, "bad id <>");
        MockHttpServletResponse response = new MockHttpServletResponse();
        AtomicReference<String> traceInChain = new AtomicReference<>();

        filter.doFilter(request, response, (req, res) -> traceInChain.set(MDC.get(TraceContext.MDC_KEY)));

        Assert.assertNotNull(traceInChain.get());
        Assert.assertTrue(traceInChain.get().matches("[0-9a-f]{32}"));
        Assert.assertEquals(traceInChain.get(), response.getHeader(TraceContext.HEADER_NAME));
    }

    @Test
    public void shouldReuseTraceAcrossErrorDispatch() throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/v1/unknown");
        request.addHeader(TraceContext.REQUEST_ID_HEADER, "first-trace");
        MockHttpServletResponse firstResponse = new MockHttpServletResponse();

        filter.doFilter(request, firstResponse, (req, res) -> { });

        request.setDispatcherType(DispatcherType.ERROR);
        request.removeHeader(TraceContext.REQUEST_ID_HEADER);
        request.addHeader(TraceContext.REQUEST_ID_HEADER, "second-trace");
        MockHttpServletResponse errorResponse = new MockHttpServletResponse();
        AtomicReference<String> traceInErrorChain = new AtomicReference<>();

        filter.doFilter(request, errorResponse, (req, res) -> traceInErrorChain.set(MDC.get(TraceContext.MDC_KEY)));

        Assert.assertEquals("first-trace", traceInErrorChain.get());
        Assert.assertEquals("first-trace", errorResponse.getHeader(TraceContext.HEADER_NAME));
    }
}
