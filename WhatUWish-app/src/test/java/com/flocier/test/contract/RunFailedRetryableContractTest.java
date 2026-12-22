package com.flocier.test.contract;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.replay.RunReplayTimeline;
import com.flocier.domain.agent.runtime.event.RunFailedPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEventMapper;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.event.RuntimeReplayEventMapper;
import com.flocier.domain.agent.runtime.event.RuntimeReplayProjection;
import org.junit.Test;

import java.time.Instant;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/**
 * OM-02：RUN_FAILED 新增 retryable 字段，只派生自稳定 errorCode，不改事件信封。
 */
public class RunFailedRetryableContractTest {

    @Test
    public void retryableIsTrueOnlyForMaxStepsReachedAndKeepsLegacyGetterShape() {
        RunFailedPayload maxSteps = new RunFailedPayload("FAILED",
                RunFailedPayload.MAX_STEPS_REACHED, "已达到步数上限");
        RunFailedPayload timeout = new RunFailedPayload("FAILED", "TOOL_TIMEOUT", "工具超时");
        RunFailedPayload missingCode = new RunFailedPayload("FAILED", null, "失败");

        assertTrue(maxSteps.isRetryable());
        assertFalse(timeout.isRetryable());
        assertFalse(missingCode.isRetryable());
        assertEquals("FAILED", maxSteps.getStatus());
        assertEquals("MAX_STEPS_REACHED", maxSteps.getErrorCode());
        assertEquals("已达到步数上限", maxSteps.getErrorMessage());

        JSONObject json = JSON.parseObject(JSON.toJSONString(maxSteps));
        assertTrue(json.getBooleanValue("retryable"));
        assertEquals("FAILED", json.getString("status"));
        assertEquals("MAX_STEPS_REACHED", json.getString("errorCode"));
        assertFalse(JSON.parseObject(JSON.toJSONString(timeout)).getBooleanValue("retryable"));
        assertFalse("显式覆盖需尊重入参", new RunFailedPayload("FAILED", "DEMO", "demo", false).isRetryable());
        assertTrue(new RunFailedPayload("FAILED", "DEMO", "demo", true).isRetryable());
    }

    @Test
    public void liveRunFailedMapsRetryableFromLedgerErrorCode() {
        RuntimeEventMapper mapper = new RuntimeEventMapper();

        RunFailedPayload maxSteps = payload(mapper.runFinished(failedRun("MAX_STEPS_REACHED")));
        RunFailedPayload generic = payload(mapper.runFinished(failedRun("react_workflow_execute_failed")));

        assertTrue(maxSteps.isRetryable());
        assertEquals("MAX_STEPS_REACHED", maxSteps.getErrorCode());
        assertFalse(generic.isRetryable());
        assertEquals("react_workflow_execute_failed", generic.getErrorCode());
        assertTrue(generic.getErrorMessage() != null && !generic.getErrorMessage().isBlank());
    }

    @Test
    public void replayRunFailedUsesSameRetryableContract() {
        RuntimeReplayEventMapper replayMapper = new RuntimeReplayEventMapper();
        RunLedgerEntity maxStepsRun = failedRun("MAX_STEPS_REACHED");
        RunLedgerEntity otherRun = failedRun("LLM_TIMEOUT");

        RuntimeReplayProjection maxSteps = replayMapper.project(maxStepsRun,
                RunReplayTimeline.builder().sessionId("sess").runId("run-1").entries(List.of()).build());
        RuntimeReplayProjection other = replayMapper.project(otherRun,
                RunReplayTimeline.builder().sessionId("sess").runId("run-2").entries(List.of()).build());

        RunFailedPayload replayMaxSteps = maxSteps.getEvents().stream()
                .filter(event -> event.getEventType() == RuntimeEventType.RUN_FAILED)
                .map(event -> (RunFailedPayload) event.getPayload())
                .findFirst().orElseThrow();
        RunFailedPayload replayOther = other.getEvents().stream()
                .filter(event -> event.getEventType() == RuntimeEventType.RUN_FAILED)
                .map(event -> (RunFailedPayload) event.getPayload())
                .findFirst().orElseThrow();

        assertTrue(replayMaxSteps.isRetryable());
        assertFalse(replayOther.isRetryable());
    }

    private static RunLedgerEntity failedRun(String errorCode) {
        Instant now = Instant.parse("2026-12-01T08:00:00Z");
        return RunLedgerEntity.builder()
                .runId("run-" + errorCode)
                .sessionId("sess-contract")
                .requestId("req-contract")
                .agentId("react-runtime")
                .status("FAILED")
                .startedAt(now)
                .finishedAt(now.plusSeconds(1))
                .errorCode(errorCode)
                .errorMessage("运行失败")
                .build();
    }

    private static RunFailedPayload payload(com.flocier.domain.agent.runtime.event.RuntimeEventDraft draft) {
        assertEquals(RuntimeEventType.RUN_FAILED, draft.getEventType());
        return (RunFailedPayload) draft.getPayload();
    }
}
