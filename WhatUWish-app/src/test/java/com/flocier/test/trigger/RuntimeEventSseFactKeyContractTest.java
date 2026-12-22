package com.flocier.test.trigger;

import com.flocier.domain.agent.runtime.desktopcontrol.DesktopControlRecord;
import com.flocier.domain.agent.runtime.event.ArtifactCreatedPayload;
import com.flocier.domain.agent.runtime.event.ContextUsagePayload;
import com.flocier.domain.agent.runtime.event.DesktopControlPayload;
import com.flocier.domain.agent.runtime.event.InputFilePayload;
import com.flocier.domain.agent.runtime.event.LlmFailedPayload;
import com.flocier.domain.agent.runtime.event.LlmResponsePayload;
import com.flocier.domain.agent.runtime.event.LlmRetryPayload;
import com.flocier.domain.agent.runtime.event.LlmStreamDeltaPayload;
import com.flocier.domain.agent.runtime.event.ReportContentDeltaPayload;
import com.flocier.domain.agent.runtime.event.RunCancelledPayload;
import com.flocier.domain.agent.runtime.event.RunCompletedPayload;
import com.flocier.domain.agent.runtime.event.RunFailedPayload;
import com.flocier.domain.agent.runtime.event.RunStartedPayload;
import com.flocier.domain.agent.runtime.event.RunStatusPayload;
import com.flocier.domain.agent.runtime.event.RunSupersededPayload;
import com.flocier.domain.agent.runtime.event.RunWaitingUserInputPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.event.ToolArgsDeltaPayload;
import com.flocier.domain.agent.runtime.event.ToolProgressPayload;
import com.flocier.domain.agent.runtime.event.ToolResultPayload;
import com.flocier.domain.agent.runtime.event.ToolStartedPayload;
import org.junit.Test;

import java.lang.reflect.Method;
import java.time.Instant;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * D216：续流去重契约只覆盖有稳定业务 identity 的事件；
 * 非 durable 瞬态事件没有 factKey，只按单连接 eventId 去重。
 */
public class RuntimeEventSseFactKeyContractTest {

    @Test
    public void coveredEventTypesDeriveStableBusinessFactKeys() throws Exception {
        assertEquals("LLM_RESPONSE:llm:llm-1", key("LLM_RESPONSE",
                new LlmResponsePayload("llm-1", 1, "model", "react", "answer")));
        assertEquals("LLM_REASONING:llm:llm-1", key("LLM_REASONING",
                new LlmResponsePayload("llm-1", 1, "model", "reasoning", "think")));
        assertEquals("LLM_FAILED:llm:llm-2", key("LLM_FAILED",
                new LlmFailedPayload("llm-2", 1, "model", "react", "FAILED", "E", "失败", 10L)));
        assertEquals("LLM_STREAM_DELTA:delta:llm-3:content:1", key("LLM_STREAM_DELTA",
                new LlmStreamDeltaPayload("llm-3", 1, LlmStreamDeltaPayload.CHANNEL_CONTENT, 1, "hi")));
        assertEquals("LLM_STREAM_DELTA:delta:llm-3:reasoning:2", key("LLM_STREAM_DELTA",
                new LlmStreamDeltaPayload("llm-3", 1, LlmStreamDeltaPayload.CHANNEL_REASONING, 2, "hmm")));

        assertEquals("TOOL_STARTED:tool:tool-1", key("TOOL_STARTED",
                new ToolStartedPayload("tool-1", "call-1", "llm-1", 1, "echo", "RUNNING", null, "{}")));
        assertEquals("TOOL_RESULT:tool:tool-1", key("TOOL_RESULT",
                new ToolResultPayload("tool-1", "call-1", "llm-1", 1, "echo", "SUCCESS", null, "{}",
                        "ok", null, null, List.of())));
        assertEquals("TOOL_PROGRESS:progress:evt-1", key("TOOL_PROGRESS",
                new ToolProgressPayload("evt-1", "tool-1", "echo", 1, "stage", "RUNNING", "working",
                        null, null, null, null)));
        assertEquals("ARTIFACT_CREATED:artifact:art-1", key("ARTIFACT_CREATED",
                new ArtifactCreatedPayload("art-1", "ref", "report.md", "markdown", "text/markdown", 10L,
                        "summary", "PRIVATE", "tool-1", "done", "READY", null, false, true)));
        assertEquals("INPUT_FILE:file:file-1", key("INPUT_FILE",
                new InputFilePayload("file-1", "a.txt", "text/plain", 5L, 1, "READY")));

        DesktopControlRecord record = new DesktopControlRecord();
        record.setControlId("desk-1");
        record.setStatus("PENDING");
        assertEquals("DESKTOP_CONTROL:desktop:desk-1", key("DESKTOP_CONTROL", DesktopControlPayload.from(record)));

        assertEquals("RUN_SUPERSEDED:superseded:old-run:new-run", key("RUN_SUPERSEDED",
                new RunSupersededPayload("old-run", "new-run", "EDIT", Instant.EPOCH, "edit")));

        assertEquals("RUN_STARTED:run", key("RUN_STARTED", new RunStartedPayload("RUNNING", "task")));
        assertEquals("RUN_COMPLETED:run", key("RUN_COMPLETED",
                new RunCompletedPayload("COMPLETED", "done", List.of(), null)));
        assertEquals("RUN_FAILED:run", key("RUN_FAILED",
                new RunFailedPayload("FAILED", "MAX_STEPS_REACHED", "max steps")));
        assertEquals("RUN_CANCELLED:run", key("RUN_CANCELLED",
                new RunCancelledPayload("CANCELLED", "stopped")));
        assertEquals("RUN_WAITING_USER_INPUT:run", key("RUN_WAITING_USER_INPUT",
                new RunWaitingUserInputPayload()));
    }

    @Test
    public void transientNonDurableEventTypesHaveNoCrossSourceFactKey() throws Exception {
        assertNull("RUN_STATUS 仅按单连接 eventId 去重", key("RUN_STATUS",
                new RunStatusPayload("RUNNING", "working")));
        assertNull("REPORT_CONTENT_DELTA 非 durable", key("REPORT_CONTENT_DELTA",
                new ReportContentDeltaPayload("tool-1", "report", "markdown", 1, "chunk")));
        assertNull("CONTEXT_USAGE 非 durable", key("CONTEXT_USAGE",
                new ContextUsagePayload(1, 1, 100, 2, "provider", "UNKNOWN")));
        assertNull("LLM_RETRY 非 durable", key("LLM_RETRY",
                new LlmRetryPayload(2, 3, 100L, "E", "model")));
        assertNull("TOOL_ARGS_DELTA 非 durable", key("TOOL_ARGS_DELTA",
                new ToolArgsDeltaPayload("llm-1", 1, "call-1", "echo", "{}", 1)));

        // 未覆盖类型/非法载荷不产生去重 key，避免误吞不同事件。
        assertNull(key("UNKNOWN_EVENT", new RunStatusPayload("RUNNING", "x")));
        assertNull(key("RUN_STARTED", "not-a-payload"));
        assertNull(key("RUN_STARTED", null));
    }

    @Test
    public void contractExplicitlyClassifiesEveryRuntimeEventType() {
        // 新增事件类型若未在 D216 契约定性，这里会失败，避免静默落入“无 factKey”。
        java.util.Set<RuntimeEventType> covered = java.util.EnumSet.of(
                RuntimeEventType.LLM_RESPONSE, RuntimeEventType.LLM_REASONING, RuntimeEventType.LLM_FAILED,
                RuntimeEventType.LLM_STREAM_DELTA, RuntimeEventType.TOOL_STARTED, RuntimeEventType.TOOL_RESULT,
                RuntimeEventType.TOOL_PROGRESS, RuntimeEventType.ARTIFACT_CREATED, RuntimeEventType.INPUT_FILE,
                RuntimeEventType.DESKTOP_CONTROL, RuntimeEventType.RUN_SUPERSEDED,
                RuntimeEventType.RUN_STARTED, RuntimeEventType.RUN_COMPLETED, RuntimeEventType.RUN_FAILED,
                RuntimeEventType.RUN_CANCELLED, RuntimeEventType.RUN_WAITING_USER_INPUT);
        java.util.Set<RuntimeEventType> transientOnly = java.util.EnumSet.of(
                RuntimeEventType.RUN_STATUS, RuntimeEventType.REPORT_CONTENT_DELTA,
                RuntimeEventType.CONTEXT_USAGE, RuntimeEventType.LLM_RETRY, RuntimeEventType.TOOL_ARGS_DELTA);
        java.util.Set<RuntimeEventType> all = java.util.EnumSet.allOf(RuntimeEventType.class);
        java.util.Set<RuntimeEventType> classified = java.util.EnumSet.noneOf(RuntimeEventType.class);
        classified.addAll(covered);
        classified.addAll(transientOnly);
        assertTrue("分类不得重叠", covered.stream().noneMatch(transientOnly::contains));
        assertEquals("每个 RuntimeEventType 都必须显式归入覆盖或非去重集合", all, classified);
    }

    private static String key(String eventType, Object payload) throws Exception {
        Class<?> type = Class.forName("com.flocier.trigger.http.RuntimeEventSseEmitterSubscription");
        Method method = type.getDeclaredMethod("factKey", String.class, Object.class);
        method.setAccessible(true);
        return (String) method.invoke(null, eventType, payload);
    }
}
