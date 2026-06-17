package com.flocier.domain.agent.runtime.agent.tool.impl;

import com.alibaba.fastjson.JSON;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.BaseTool;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.util.StringUtils;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Python 工具适配器。
 * 负责把 Java 侧 ToolInvokeRequest 转发到 Python FastAPI，
 * 并把完整包装结果与给 LLM 的 observation 分开返回。
 */
@RequiredArgsConstructor
public class PythonToolAdapter implements BaseTool {

    private final String name;
    private final String description;
    private final Object params;
    private final String pythonService;
    private final String pythonEndpoint;
    private final PythonToolClient pythonToolClient;

    @Override
    public String name() {
        return name;
    }

    @Override
    public String description() {
        return description;
    }

    @Override
    public Object params() {
        return params;
    }

    @Override
    public Object execute(Object input, AgentContext context) {
        if (!(input instanceof ToolInvokeRequest request)) {
            return failed(
                    "invalid_python_tool_input",
                    "PythonToolAdapter only accepts ToolInvokeRequest input"
            );
        }
        if (!StringUtils.hasText(pythonService) || !StringUtils.hasText(pythonEndpoint)) {
            return failed(
                    "python_tool_config_missing",
                    "Python tool service url or endpoint is missing"
            );
        }

        PythonToolResponseEntity response = pythonToolClient.execute(
                pythonService,
                pythonEndpoint,
                name,
                request,
                context
        );
        Map<String, Object> rawPayload = buildRawPayload(response);
        return PythonToolResultPayload.builder()
                .llmObservation(resolveObservation(response))
                .toolResult(JSON.toJSONString(rawPayload))
                .success(response.isSuccess())
                .errorCode(response.getErrorCode())
                .errorMessage(response.getErrorMessage())
                .rawPayload(rawPayload)
                .structured(response.getStructured() == null ? new LinkedHashMap<>() : new LinkedHashMap<>(response.getStructured()))
                .artifacts(response.getArtifacts() == null ? new java.util.ArrayList<>() : new java.util.ArrayList<>(response.getArtifacts()))
                .metadata(response.getMetadata() == null ? new LinkedHashMap<>() : new LinkedHashMap<>(response.getMetadata()))
                .build();
    }

    private Map<String, Object> buildRawPayload(PythonToolResponseEntity response) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("type", "python");
        result.put("service", pythonService);
        result.put("endpoint", pythonEndpoint);
        result.put("success", response.isSuccess());
        result.put("output", response.getOutput());
        result.put("structured", response.getStructured());
        result.put("artifacts", response.getArtifacts());
        result.put("errorCode", response.getErrorCode());
        result.put("errorMessage", response.getErrorMessage());
        result.put("metadata", response.getMetadata());
        return result;
    }

    private String resolveObservation(PythonToolResponseEntity response) {
        if (response == null) {
            return "";
        }
        if (response.isSuccess()) {
            if (StringUtils.hasText(response.getOutput())) {
                return response.getOutput();
            }
            if (response.getStructured() != null && !response.getStructured().isEmpty()) {
                return JSON.toJSONString(response.getStructured());
            }
            if (response.getArtifacts() != null && !response.getArtifacts().isEmpty()) {
                return JSON.toJSONString(response.getArtifacts());
            }
            return "";
        }
        return StringUtils.hasText(response.getErrorMessage()) ? response.getErrorMessage() : "Python tool execution failed";
    }

    private PythonToolResultPayload failed(String errorCode, String errorMessage) {
        Map<String, Object> rawPayload = new LinkedHashMap<>();
        rawPayload.put("type", "python");
        rawPayload.put("success", false);
        rawPayload.put("errorCode", errorCode);
        rawPayload.put("errorMessage", errorMessage);
        rawPayload.put("structured", Map.of());
        rawPayload.put("artifacts", List.of());
        rawPayload.put("metadata", Map.of());
        return PythonToolResultPayload.builder()
                .llmObservation(errorMessage)
                .toolResult(JSON.toJSONString(rawPayload))
                .success(false)
                .errorCode(errorCode)
                .errorMessage(errorMessage)
                .rawPayload(rawPayload)
                .structured(new LinkedHashMap<>())
                .artifacts(new java.util.ArrayList<>())
                .metadata(new LinkedHashMap<>())
                .build();
    }
}
