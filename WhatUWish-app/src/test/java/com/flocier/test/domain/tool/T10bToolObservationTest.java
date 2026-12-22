package com.flocier.test.domain.tool;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolFailureObservation;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.ToolResultPayload;
import com.flocier.domain.agent.runtime.agent.tool.builtin.WorkspaceFileTool;
import com.flocier.domain.agent.runtime.workspace.RunWorkspaceService;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryConversationFileRepository;
import com.flocier.infrastructure.artifact.adapter.LocalArtifactContentStoreBackend;
import com.flocier.infrastructure.artifact.service.RoutingArtifactContentStore;
import org.junit.Assert;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.nio.file.Files;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** T-10b：workspace_* 可读 observation 与统一失败信封。 */
public class T10bToolObservationTest {

    @Rule
    public TemporaryFolder temporary = new TemporaryFolder();

    private RunWorkspaceService workspace;
    private final Map<String, WorkspaceFileTool> tools = new HashMap<>();

    @Test
    public void failureEnvelopeCoversSixCategoriesWithoutLeaks() {
        assertEnvelope("not_found", "文件不存在", "未找到", "路径");
        assertEnvelope("invalid_argument", "path 不能为空", "参数", "修正");
        assertEnvelope("upstream_error", "http://secret.example/500 chunked", "上游", "[链接]");
        assertEnvelope("RUN_CANCELLED", "用户已停止运行", "已取消", "重新发起");
        assertEnvelope("timeout", "request deadline exceeded", "超时", "缩小范围");
        assertEnvelope("execution_error", "java.lang.IllegalStateException: boom\n\tat com.x.Y(Z.java:1)",
                "异常", "不要反复重试");

        String envelope = ToolFailureObservation.format("upstream_error",
                "https://user:pass@example.test/chunked java.lang.RuntimeException", "detail");
        Assert.assertFalse(envelope.contains("http://"));
        Assert.assertFalse(envelope.contains("https://"));
        Assert.assertFalse(envelope.contains("java."));
        Assert.assertFalse(envelope.contains("chunked"));
        Assert.assertFalse(envelope.contains("\tat "));
        Assert.assertTrue(envelope.contains("tool_ok=false"));

        ToolResultPayload payload = ToolResultPayload.failure("invalid_argument", "参数无效", "raw detail");
        Assert.assertTrue(payload.getLlmObservation().startsWith("tool_ok=false"));
        Assert.assertEquals(1, occurrences(payload.getLlmObservation(), "tool_ok=false"));
    }

    @Test
    public void cancelledEnvelopeKeepsSingleReasonAndMovesUserMessageToDetail() {
        // D265：取消原因固定一句，不再输出“操作已取消，未完成。 用户已停止运行。”重复原因。
        String envelope = ToolFailureObservation.format("RUN_CANCELLED", "用户已停止运行。", "工具 bash 已取消，未执行。");
        Assert.assertEquals(1, occurrences(envelope, "操作已取消，未完成。"));
        Assert.assertTrue(envelope, envelope.contains("\n原因：操作已取消，未完成。\n下一步：如需继续，请重新发起。"));
        Assert.assertFalse(envelope, envelope.contains("未完成。 用户已停止运行"));
        Assert.assertTrue(envelope, envelope.contains("\n详情：用户已停止运行。 工具 bash 已取消，未执行。"));

        String sameMessage = ToolFailureObservation.format("RUN_CANCELLED", "操作已取消，未完成。", null);
        Assert.assertEquals(1, occurrences(sameMessage, "操作已取消，未完成。"));
        Assert.assertFalse(sameMessage, sameMessage.contains("\n详情："));
    }

    @Test
    public void workspaceToolsReturnReadableTextInsteadOfJson() throws Exception {
        var backend = new LocalArtifactContentStoreBackend(temporary.newFolder("store").getPath());
        workspace = new RunWorkspaceService(new RoutingArtifactContentStore(List.of(backend)),
                new InMemoryConversationFileRepository(), temporary.newFolder("runs").getPath());
        var context = AgentContext.builder().sessionId("session").requestId("request").traceId("trace").build();
        context.setAttribute("runId", "run");
        workspace.prepare(context, List.of());
        try {
            var file = workspace.writable(context, "outputs/notes.md");
            Files.writeString(file, "alpha\nbeta\n");
            Files.write(workspace.writable(context, "outputs/blob.bin"), new byte[]{(byte) 0xff, (byte) 0xfe, 1});

            String read = run("workspace_read", context, Map.of("path", "outputs/notes.md"));
            Assert.assertTrue(read.contains("1 | alpha"));
            Assert.assertTrue(read.contains("2 | beta"));
            Assert.assertTrue(read.contains("[已到文件末尾]"));
            Assert.assertFalse(read.contains("{\"path\""));

            String list = run("workspace_list", context, Map.of("path", "outputs"));
            Assert.assertTrue(list.contains("FILE outputs/notes.md"));
            Assert.assertTrue(list.contains("目录：outputs"));
            Assert.assertFalse(list.contains("{\"path\""));

            // D264：根目录 path 为空时复用“工作区根目录”标签，不再输出空“目录：”。
            String rootList = run("workspace_list", context, Map.of());
            Assert.assertTrue(rootList, rootList.startsWith("目录：工作区根目录\n"));
            Assert.assertFalse(rootList, rootList.startsWith("目录：\n"));

            String glob = run("workspace_glob", context, Map.of("pattern", "**/*.md"));
            Assert.assertTrue(glob.contains("FILE outputs/notes.md"));

            String grep = run("workspace_grep", context, Map.of("pattern", "alpha"));
            Assert.assertTrue(grep.contains("outputs/notes.md:1:alpha"));

            String miss = run("workspace_grep", context, Map.of("pattern", "zzz"));
            Assert.assertTrue(miss.startsWith("未找到匹配：zzz（范围：工作区根目录"));
            Assert.assertTrue(miss.contains("跳过二进制/超限文件 1 个"));

            String write = run("workspace_write", context, Map.of("path", "outputs/new.txt", "content", "hello"));
            Assert.assertTrue(write.contains("已写入 outputs/new.txt"));
            Assert.assertTrue(write.contains("workspace_register"));
            Assert.assertFalse(write.contains("{\"path\""));

            // edit 需要先读取同文件；读取后再替换。
            run("workspace_read", context, Map.of("path", "outputs/notes.md"));
            String edit = run("workspace_edit", context, Map.of(
                    "path", "outputs/notes.md", "old_string", "alpha", "new_string", "gamma"));
            Assert.assertTrue(edit.contains("已编辑 outputs/notes.md"));
            Assert.assertTrue(edit.contains("替换 1 处"));
            Assert.assertFalse(edit.contains("{\"path\""));
        } finally {
            workspace.finish(context);
        }
    }

    private String run(String toolName, AgentContext context, Map<String, Object> arguments) {
        WorkspaceFileTool tool = tools.computeIfAbsent(toolName, name -> new WorkspaceFileTool(name, workspace, null));
        ToolResultPayload payload = (ToolResultPayload) tool.execute(ToolInvokeRequest.builder()
                .toolName(toolName).toolCallId("call-1").arguments(arguments).build(), context);
        Assert.assertTrue(toolName + " failed: " + payload.getErrorMessage(), payload.isSuccess());
        Assert.assertNotNull(payload.getLlmObservation());
        return payload.getLlmObservation();
    }

    private void assertEnvelope(String code, String message, String reasonWord, String nextWord) {
        String envelope = ToolFailureObservation.format(code, message, null);
        Assert.assertTrue(envelope.startsWith("tool_ok=false"));
        Assert.assertTrue("missing reason: " + reasonWord, envelope.contains(reasonWord));
        Assert.assertTrue("missing next step: " + nextWord, envelope.contains(nextWord));
    }

    private static int occurrences(String text, String marker) {
        int count = 0;
        int index = 0;
        while ((index = text.indexOf(marker, index)) >= 0) {
            count++;
            index += marker.length();
        }
        return count;
    }
}
