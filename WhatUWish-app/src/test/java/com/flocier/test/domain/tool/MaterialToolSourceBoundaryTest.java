package com.flocier.test.domain.tool;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.react.SourceBoundaryPolicy;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.ToolResultPayload;
import com.flocier.domain.agent.runtime.agent.tool.builtin.MaterialTool;
import com.flocier.domain.agent.runtime.agent.tool.python.PythonToolClient;
import com.flocier.domain.agent.runtime.agent.tool.python.PythonToolResponseEntity;
import com.flocier.domain.agent.runtime.workspace.MaterialFileAccessResolver;
import com.flocier.domain.agent.runtime.workspace.WorkspaceOutputPersistence;
import org.junit.Assert;
import org.junit.Test;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** KI-SEC-002/T-281：Python 纵深返回的受控策略阻断不得被材料适配层降级成无结构失败。 */
public class MaterialToolSourceBoundaryTest {

    @Test
    public void preservesStructuredPolicyBlockedResponseFromPython() {
        MaterialFileAccessResolver access = mock(MaterialFileAccessResolver.class);
        when(access.prepare(any(), eq("document_template"), anyMap())).thenAnswer(invocation -> {
            Map<String, Object> arguments = invocation.getArgument(2);
            return new MaterialFileAccessResolver.Prepared(arguments, List.of(), "C:/shared/workspace");
        });
        PythonToolResponseEntity response = new PythonToolResponseEntity();
        response.setSuccess(false);
        response.setStatus("failed");
        response.setErrorCode(SourceBoundaryPolicy.EXTERNAL_SUBSTITUTION_BLOCKED_CODE);
        response.setErrorMessage("来源边界策略已阻止该工具调用。");
        response.setOutput("来源边界策略已阻止该工具调用。");
        response.setLlmObservation("tool_ok=false\n原因：来源边界策略已阻止该工具调用。\n下一步：请上传文件");
        Map<String, Object> structured = new LinkedHashMap<>();
        structured.put("toolName", "document_template");
        structured.put("errorCode", SourceBoundaryPolicy.EXTERNAL_SUBSTITUTION_BLOCKED_CODE);
        structured.put("errorMessage", "来源边界策略已阻止该工具调用。");
        structured.put("policyBlocked", true);
        structured.put("retryable", false);
        response.setStructured(structured);
        response.setLedgerFacts(List.of(Map.of(
                "factType", "tool_runtime_failure",
                "toolName", "document_template",
                "errorCode", SourceBoundaryPolicy.EXTERNAL_SUBSTITUTION_BLOCKED_CODE)));
        response.setMetadata(Map.of("policyBlocked", true));

        PythonToolClient client = mock(PythonToolClient.class);
        when(client.executeMaterial(anyString(), eq("document_template"), any(), any(), any()))
                .thenReturn(response);
        MaterialTool tool = new MaterialTool("document_template", "doc template", Map.of(),
                "http://python", client, access, mock(WorkspaceOutputPersistence.class));
        AgentContext context = AgentContext.builder()
                .sessionId("session-boundary")
                .requestId("request-boundary")
                .query("读取 D:\\project\\pom.xml")
                .task("读取 D:\\project\\pom.xml")
                .build();

        ToolResultPayload result = (ToolResultPayload) tool.execute(ToolInvokeRequest.builder()
                .toolName("document_template")
                .toolCallId("call-doc-template")
                .arguments(Map.of("action", "generate", "name", "remote-image-template",
                        "output_path", "outputs/from-template.html"))
                .build(), context);

        Assert.assertFalse(result.isSuccess());
        Assert.assertEquals("failed", result.getStatus());
        Assert.assertEquals(SourceBoundaryPolicy.EXTERNAL_SUBSTITUTION_BLOCKED_CODE, result.getErrorCode());
        Assert.assertTrue(result.getLlmObservation().startsWith("tool_ok=false"));
        Assert.assertTrue(result.getLlmObservation().contains("来源边界策略已阻止"));
        Map<?, ?> resultStructured = (Map<?, ?>) result.getStructuredOutput();
        Assert.assertEquals(Boolean.TRUE, resultStructured.get("policyBlocked"));
        Assert.assertEquals(SourceBoundaryPolicy.EXTERNAL_SUBSTITUTION_BLOCKED_CODE,
                resultStructured.get("errorCode"));
        Assert.assertEquals(1, result.getLedgerFacts().size());
        Assert.assertEquals(SourceBoundaryPolicy.EXTERNAL_SUBSTITUTION_BLOCKED_CODE,
                result.getLedgerFacts().get(0).get("errorCode"));
    }
}
