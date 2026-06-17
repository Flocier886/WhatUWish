package com.flocier.domain.agent.runtime.agent.tool.impl;

import com.alibaba.fastjson.JSON;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Python 工具 HTTP 客户端。
 * 负责把 Java 侧工具调用请求发送给 FastAPI 服务，并解析统一响应结构。
 */
@Slf4j
@Component
public class PythonToolClient {

    private final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(5))
            .build();

    /**
     * 调用 Python FastAPI 工具服务，并将结果解析为结构化响应对象。
     */
    public PythonToolResponseEntity execute(String baseUrl,
                                            String endpoint,
                                            String toolName,
                                            ToolInvokeRequest request,
                                            AgentContext context) {
        String url = normalizeUrl(baseUrl, endpoint);
        String requestBody = JSON.toJSONString(buildPayload(toolName, request, context));
        try {
            HttpRequest httpRequest = HttpRequest.newBuilder()
                    .uri(URI.create(url))
                    .timeout(Duration.ofSeconds(15))
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(requestBody))
                    .build();
            HttpResponse<String> response = httpClient.send(httpRequest, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() >= 200 && response.statusCode() < 300) {
                return JSON.parseObject(response.body(), PythonToolResponseEntity.class);
            }
            log.warn("python tool http call failed, toolName={}, statusCode={}, body={}", toolName, response.statusCode(), response.body());
            PythonToolResponseEntity failed = new PythonToolResponseEntity();
            failed.setSuccess(false);
            failed.setErrorCode("python_tool_http_error");
            failed.setErrorMessage("Python 工具服务返回非成功状态: " + response.statusCode());
            failed.setMetadata(Map.of("responseBody", response.body()));
            return failed;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            log.error("python tool call interrupted, toolName={}, url={}", toolName, url, e);
            PythonToolResponseEntity failed = new PythonToolResponseEntity();
            failed.setSuccess(false);
            failed.setErrorCode("python_tool_call_interrupted");
            failed.setErrorMessage(e.getMessage());
            return failed;
        } catch (IOException e) {
            log.error("python tool io call failed, toolName={}, url={}", toolName, url, e);
            PythonToolResponseEntity failed = new PythonToolResponseEntity();
            failed.setSuccess(false);
            failed.setErrorCode("python_tool_io_error");
            failed.setErrorMessage(e.getMessage());
            return failed;
        } catch (Exception e) {
            log.error("python tool call failed, toolName={}, url={}", toolName, url, e);
            PythonToolResponseEntity failed = new PythonToolResponseEntity();
            failed.setSuccess(false);
            failed.setErrorCode("python_tool_call_failed");
            failed.setErrorMessage(e.getMessage());
            return failed;
        }
    }

    private Map<String, Object> buildPayload(String toolName, ToolInvokeRequest request, AgentContext context) {
        Map<String, Object> root = new LinkedHashMap<>();
        root.put("toolName", toolName);
        root.put("arguments", request == null || request.getArguments() == null ? Map.of() : request.getArguments());

        Map<String, Object> toolContext = new LinkedHashMap<>();
        toolContext.put("sessionId", firstNonBlank(
                context == null ? null : context.getSessionId(),
                request == null ? null : request.getSessionId()));
        toolContext.put("runId", context == null ? null : context.getAttribute("runId"));
        toolContext.put("requestId", firstNonBlank(
                context == null ? null : context.getRequestId(),
                request == null ? null : request.getRequestId()));
        toolContext.put("traceId", context == null ? null : context.getTraceId());
        toolContext.put("toolCallId", request == null ? null : request.getToolCallId());
        toolContext.put("step", request == null ? null : request.getStep());
        toolContext.put("agentId", context == null ? null : context.getAttribute("agentId"));
        root.put("context", toolContext);
        return root;
    }

    private String normalizeUrl(String baseUrl, String endpoint) {
        String normalizedBase = baseUrl.endsWith("/") ? baseUrl.substring(0, baseUrl.length() - 1) : baseUrl;
        String normalizedEndpoint = endpoint.startsWith("/") ? endpoint : "/" + endpoint;
        return normalizedBase + normalizedEndpoint;
    }

    private String firstNonBlank(String first, String second) {
        if (first != null && !first.isBlank()) {
            return first;
        }
        return second;
    }
}
