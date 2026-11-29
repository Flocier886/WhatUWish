package com.flocier.trigger.http.support;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;

/**
 * 在认证过滤器之前建立 traceId；错误 dispatch 复用首次请求的值，不重新生成。
 * 不修改 body，只为统一错误结构与日志提供同一个关联 ID。
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 10)
public class TraceIdFilter extends OncePerRequestFilter {

    @Override
    protected boolean shouldNotFilterErrorDispatch() {
        return false;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String traceId = (String) request.getAttribute(TraceContext.ATTRIBUTE_NAME);
        if (traceId == null || traceId.isBlank()) {
            traceId = TraceContext.resolve(request.getHeader(TraceContext.REQUEST_ID_HEADER));
            request.setAttribute(TraceContext.ATTRIBUTE_NAME, traceId);
        }
        String previous = TraceContext.attach(traceId);
        if (!response.isCommitted()) {
            response.setHeader(TraceContext.HEADER_NAME, traceId);
        }
        try {
            chain.doFilter(request, response);
        } finally {
            TraceContext.restore(previous);
        }
    }
}
