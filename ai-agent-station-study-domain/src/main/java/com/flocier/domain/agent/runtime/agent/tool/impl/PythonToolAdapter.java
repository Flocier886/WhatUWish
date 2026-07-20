package com.flocier.domain.agent.runtime.agent.tool.impl;

import com.alibaba.fastjson.JSON;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.BaseTool;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.ToolResultPayload;
import lombok.RequiredArgsConstructor;
import org.springframework.util.StringUtils;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Python 工具适配器。
 * 负责把 Java 侧 ToolInvokeRequest 转发到 Python FastAPI，并直接映射工具自带结果协议。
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
                    "PythonToolAdapter only accepts ToolInvokeRequest input",
                    "Python 工具调用入参无效，无法继续执行。"
            );
        }
        if (!StringUtils.hasText(pythonService) || !StringUtils.hasText(pythonEndpoint)) {
            return failed(
                    "python_tool_config_missing",
                    "Python tool service url or endpoint is missing",
                    "Python 工具服务配置缺失，当前无法调用该工具。"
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
        return ToolResultPayload.builder()
                .success(response.isSuccess())
                .status(resolveStatus(response))
                .toolResult(resolveToolResult(response, rawPayload))
                .llmObservation(resolveObservation(response))
                .structuredOutput(response.getStructured() == null ? new LinkedHashMap<>() : new LinkedHashMap<>(response.getStructured()))
                .ledgerFacts(copyLedgerFacts(response.getLedgerFacts()))
                .artifactRefs(resolveArtifactRefs(response.getArtifacts()))
                .errorCode(response.getErrorCode())
                .errorMessage(response.getErrorMessage())
                .metadata(response.getMetadata() == null ? new LinkedHashMap<>() : new LinkedHashMap<>(response.getMetadata()))
                .rawPayload(rawPayload)
                .build();
    }

    private Map<String, Object> buildRawPayload(PythonToolResponseEntity response) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("type", "python");
        result.put("service", pythonService);
        result.put("endpoint", pythonEndpoint);
        result.put("success", response.isSuccess());
        result.put("status", response.getStatus());
        result.put("output", response.getOutput());
        result.put("llmObservation", response.getLlmObservation());
        result.put("structured", response.getStructured());
        result.put("ledgerFacts", response.getLedgerFacts());
        result.put("artifacts", response.getArtifacts());
        result.put("errorCode", response.getErrorCode());
        result.put("errorMessage", response.getErrorMessage());
        result.put("metadata", response.getMetadata());
        return result;
    }

    private String resolveStatus(PythonToolResponseEntity response) {
        if (response == null) {
            return "failed";
        }
        if (StringUtils.hasText(response.getStatus())) {
            return response.getStatus().trim();
        }
        return response.isSuccess() ? "success" : "failed";
    }

    private String resolveToolResult(PythonToolResponseEntity response, Map<String, Object> rawPayload) {
        if (response == null) {
            return "";
        }
        if (StringUtils.hasText(response.getOutput())) {
            return response.getOutput();
        }
        if (response.getStructured() != null && !response.getStructured().isEmpty()) {
            return JSON.toJSONString(response.getStructured());
        }
        if (response.getArtifacts() != null && !response.getArtifacts().isEmpty()) {
            return JSON.toJSONString(response.getArtifacts());
        }
        return JSON.toJSONString(rawPayload);
    }

    private String resolveObservation(PythonToolResponseEntity response) {
        if (response == null) {
            return "";
        }
        if (StringUtils.hasText(response.getLlmObservation())) {
            return response.getLlmObservation();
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

    private List<Map<String, Object>> copyLedgerFacts(List<Map<String, Object>> ledgerFacts) {
        if (ledgerFacts == null || ledgerFacts.isEmpty()) {
            return List.of();
        }
        List<Map<String, Object>> copied = new java.util.ArrayList<>();
        for (Map<String, Object> item : ledgerFacts) {
            if (item == null || item.isEmpty()) {
                continue;
            }
            copied.add(new LinkedHashMap<>(item));
        }
        return copied;
    }

    private List<String> resolveArtifactRefs(List<Map<String, Object>> artifacts) {
        if (artifacts == null || artifacts.isEmpty()) {
            return List.of();
        }
        return artifacts.stream()
                .map(item -> item == null ? null : firstNonBlank(
                        item.get("artifactRef") == null ? null : String.valueOf(item.get("artifactRef")),
                        item.get("storageRef") == null ? null : String.valueOf(item.get("storageRef")),
                        item.get("path") == null ? null : String.valueOf(item.get("path")),
                        item.get("fileName") == null ? null : String.valueOf(item.get("fileName")),
                        item.get("name") == null ? null : String.valueOf(item.get("name"))
                ))
                .filter(java.util.Objects::nonNull)
                .filter(StringUtils::hasText)
                .toList();
    }

    private String firstNonBlank(String... values) {
        if (values == null) {
            return null;
        }
        for (String value : values) {
            if (StringUtils.hasText(value)) {
                return value;
            }
        }
        return null;
    }

    private ToolResultPayload failed(String errorCode, String errorMessage, String llmObservation) {
        Map<String, Object> rawPayload = new LinkedHashMap<>();
        rawPayload.put("type", "python");
        rawPayload.put("success", false);
        rawPayload.put("status", "failed");
        rawPayload.put("errorCode", errorCode);
        rawPayload.put("errorMessage", errorMessage);
        rawPayload.put("structured", Map.of());
        rawPayload.put("ledgerFacts", List.of());
        rawPayload.put("artifacts", List.of());
        rawPayload.put("metadata", Map.of());
        return ToolResultPayload.builder()
                .success(false)
                .status("failed")
                .toolResult(errorMessage)
                .llmObservation(llmObservation)
                .errorCode(errorCode)
                .errorMessage(errorMessage)
                .structuredOutput(new LinkedHashMap<>())
                .ledgerFacts(List.of())
                .artifactRefs(List.of())
                .metadata(new LinkedHashMap<>())
                .rawPayload(rawPayload)
                .build();
    }
}
