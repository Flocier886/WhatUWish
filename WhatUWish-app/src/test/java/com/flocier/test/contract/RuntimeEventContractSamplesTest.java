package com.flocier.test.contract;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeHistoryEventDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeRunReplayDTO;
import com.flocier.domain.agent.runtime.event.RunFailedPayload;
import com.flocier.domain.agent.runtime.event.RunStartedPayload;
import com.flocier.domain.agent.runtime.event.RunStatusPayload;
import com.flocier.domain.agent.runtime.event.RunWaitingUserInputPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEvent;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRecord;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestStatuses;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * 直接消费 docs/contracts/runtime-event-v1/ 的唯一源样例，防止契约与真实 DTO 漂移。
 *
 * <p>样例不复制到 src/test/resources；测试从仓库文档目录读取，保证前后端消费同一份文件。</p>
 */
public class RuntimeEventContractSamplesTest {

    private static final List<String> EVENT_SAMPLES = List.of(
            "run-started.json",
            "llm-response.json",
            "tool-started.json",
            "tool-progress.json",
            "tool-result.json",
            "artifact-created.json",
            "run-waiting-user-input-question.json",
            "run-waiting-user-input-desktop.json",
            "run-cancelled.json",
            "run-completed.json",
            "run-failed.json");

    private static final Set<String> KNOWN_EVENT_TYPES = Set.of(
            "RUN_STARTED", "INPUT_FILE", "RUN_STATUS", "LLM_REASONING", "LLM_RESPONSE", "LLM_STREAM_DELTA",
            "TOOL_STARTED", "TOOL_PROGRESS",
            "REPORT_CONTENT_DELTA", "TOOL_RESULT", "ARTIFACT_CREATED", "DESKTOP_CONTROL",
            "RUN_WAITING_USER_INPUT", "RUN_COMPLETED", "RUN_FAILED", "RUN_CANCELLED");

    @Test
    public void everyEventSampleCarriesCompleteEnvelopeAndRoundTripsThroughDto() throws Exception {
        for (String file : EVENT_SAMPLES) {
            JSONObject json = readEvent(file);
            assertEnvelope(json, file);
            assertEquals("v1", json.getString("schemaVersion"));
            assertTrue(file + " eventType", KNOWN_EVENT_TYPES.contains(json.getString("eventType")));
            assertTrue(file + " sequence", json.getLongValue("sequence") >= 1);
            Instant.parse(json.getString("occurredAt"));

            RuntimeHistoryEventDTO dto = toHistoryEvent(json);
            JSONObject roundTrip = JSON.parseObject(JSON.toJSONString(dto));
            assertEquals(json.getString("eventId"), roundTrip.getString("eventId"));
            assertEquals(json.getLongValue("sequence"), roundTrip.getLongValue("sequence"));
            assertEquals(json.getString("eventType"), roundTrip.getString("eventType"));
            assertEquals(json.getString("runId"), roundTrip.getString("runId"));

            // 生产信封校验：缺 identity / 非正 sequence 会直接抛错。
            new RuntimeEvent(json.getString("schemaVersion"), json.getString("eventId"),
                    json.getLongValue("sequence"), RuntimeEventType.valueOf(json.getString("eventType")),
                    Instant.parse(json.getString("occurredAt")), json.getString("sessionId"),
                    json.getString("runId"), json.getString("requestId"), json.getString("agentId"),
                    new RunStatusPayload("RUNNING", "contract"));
        }
    }

    @Test
    public void llmToolAndArtifactPayloadsKeepStableFields() throws Exception {
        JSONObject llm = payload("llm-response.json");
        assertEquals("llm-contract-0001", llm.getString("llmInvocationId"));
        assertFalse(llm.getString("text").isBlank());

        JSONObject started = payload("tool-started.json");
        JSONObject result = payload("tool-result.json");
        assertEquals(started.getString("toolInvocationId"), result.getString("toolInvocationId"));
        assertFalse(result.getString("observation").isBlank());
        assertFalse(result.getString("resultSummary").isBlank());
        assertFalse(result.getString("toolResult").isBlank());
        assertFalse(result.getBooleanValue("toolResultTruncated"));
        assertFalse("toolResult 不得复制 observation",
                result.getString("observation").equals(result.getString("toolResult")));
        assertEquals("SUCCEEDED", result.getString("status"));

        JSONObject progress = payload("tool-progress.json");
        JSONObject progressEvent = readEvent("tool-progress.json");
        assertEquals(progressEvent.getString("eventId"), progress.getString("runtimeEventId"));
        assertFalse(progress.getString("stage").isBlank());

        JSONObject artifact = payload("artifact-created.json");
        assertFalse(artifact.getJSONObject("view").isEmpty());
        assertEquals("v1", artifact.getJSONObject("view").getString("schemaVersion"));
        assertTrue(artifact.getJSONObject("view").getJSONObject("capabilities").getBooleanValue("preview"));
        assertEquals("markdown", artifact.getJSONObject("preview").getString("kind"));
    }

    @Test
    public void hitlQuestionPayloadExposesAnswerContract() throws Exception {
        JSONObject hitl = payload("run-waiting-user-input-question.json");
        assertEquals("uir-contract-0001", hitl.getString("requestId"));
        assertEquals("QUESTION", hitl.getString("kind"));
        assertFalse(hitl.getString("question").isBlank());
        assertTrue(hitl.containsKey("allowFreeText"));
        assertFalse(hitl.getString("expiresAt").isBlank());
        JSONArray options = hitl.getJSONArray("options");
        assertFalse(options.isEmpty());
        for (int index = 0; index < options.size(); index++) {
            JSONObject option = options.getJSONObject(index);
            assertFalse(option.getString("id").isBlank());
            assertFalse(option.getString("label").isBlank());
        }
    }

    @Test
    public void hitlSnapshotOptionalFieldsRoundTripWithoutChangingWireStatus() {
        UserInputRequestRecord record = new UserInputRequestRecord();
        record.setRequestId("uir-contract-0002");
        record.setRunId("run-contract-0002");
        record.setSessionId("sess-contract-0002");
        record.setUserId("user-contract");
        record.setToolCallId("call-contract-0002");
        record.setKind("QUESTION");
        record.setQuestion("摘要要按产品线还是按客户拆分？");
        record.setQuestionsJson("[{\"id\":\"q1\",\"question\":\"摘要要按产品线还是按客户拆分？\","
                + "\"options\":[{\"id\":\"by-product\",\"label\":\"按产品线\"}],"
                + "\"multiSelect\":false,\"allowOther\":true}]");
        record.setAllowFreeText(true);
        record.setStatus(UserInputRequestStatuses.ANSWERED);
        record.setAnswersJson("[{\"questionId\":\"q1\",\"optionIds\":[\"by-product\"]}]");
        record.setAnsweredAt(Instant.parse("2026-12-01T08:11:00Z"));
        record.setResumeRequestId("resume-contract-0002");
        record.setResumeRunId("run-contract-0003");

        JSONObject json = JSON.parseObject(JSON.toJSONString(RunWaitingUserInputPayload.from(record)));

        // wire status 保持 v1 语义；问题生命周期放在 requestStatus。
        assertEquals("WAITING_USER_INPUT", json.getString("status"));
        assertEquals("ANSWERED", json.getString("requestStatus"));
        assertEquals("2026-12-01T08:11:00Z", json.getString("answeredAt"));
        assertEquals("resume-contract-0002", json.getString("resumeRequestId"));
        assertEquals("run-contract-0003", json.getString("resumeRunId"));
        assertFalse(json.getJSONArray("questions").isEmpty());
        assertFalse(json.getJSONArray("answers").isEmpty());
        assertEquals("uir-contract-0002", json.getString("requestId"));

        // 样例中的 PENDING payload 仍可读；新增字段缺失时按现状降级。
        RunWaitingUserInputPayload pending = new RunWaitingUserInputPayload();
        assertNull(pending.getQuestions());
        assertNull(pending.getAnswers());
        assertNull(pending.getRequestStatus());
    }

    @Test
    public void waitingWithoutRequestIdStaysDesktopTakeover() throws Exception {
        JSONObject desktop = payload("run-waiting-user-input-desktop.json");
        assertFalse(desktop.containsKey("requestId"));
        assertEquals("等待用户完成桌面操作", desktop.getString("message"));
        // 生产默认构造即桌面语义：requestId 缺失不产生可回答问题。
        RunWaitingUserInputPayload fallback = new RunWaitingUserInputPayload();
        assertNull(fallback.getRequestId());
        assertNull(fallback.getQuestion());
    }

    @Test
    public void terminalPayloadsCarryUserVisibleOutcome() throws Exception {
        assertEquals("COMPLETED", payload("run-completed.json").getString("status"));
        assertFalse(payload("run-completed.json").getString("summary").isBlank());

        JSONObject failed = payload("run-failed.json");
        assertEquals("FAILED", failed.getString("status"));
        assertFalse(failed.getString("errorCode").isBlank());
        assertFalse(failed.getString("errorMessage").isBlank());
        // OM-02：RUN_FAILED payload 固定携带 retryable；样例 TOOL_TIMEOUT 按 errorCode 派生为 false。
        assertTrue("run-failed.json 样例应携带 retryable", failed.containsKey("retryable"));
        assertFalse("TOOL_TIMEOUT 不可重试", failed.getBooleanValue("retryable"));
        assertFalse("样例 retryable 应与生产派生口径一致", new RunFailedPayload("FAILED",
                failed.getString("errorCode"), failed.getString("errorMessage")).isRetryable());

        assertEquals("CANCELLED", payload("run-cancelled.json").getString("status"));
    }

    @Test
    public void legacyReplayWithoutHitlFieldsIsReadableAsDesktopTakeover() throws Exception {
        JSONObject replay = JSON.parseObject(readText("replay-v1-pre-hitl.json"));
        JSONArray events = replay.getJSONArray("events");
        assertFalse(events.isEmpty());

        List<RuntimeHistoryEventDTO> history = new ArrayList<>();
        long previousSequence = 0;
        for (int index = 0; index < events.size(); index++) {
            JSONObject event = events.getJSONObject(index);
            assertEnvelope(event, "replay-v1-pre-hitl.json#events[" + index + "]");
            assertTrue("sequence must increase", event.getLongValue("sequence") > previousSequence);
            previousSequence = event.getLongValue("sequence");
            JSONObject payload = event.getJSONObject("payload");
            assertFalse("旧回放不得凭空出现 HITL requestId", payload.containsKey("requestId"));
            history.add(toHistoryEvent(event));
        }

        RuntimeRunReplayDTO dto = new RuntimeRunReplayDTO(replay.getString("runId"), replay.getString("sessionId"),
                replay.getString("requestId"), replay.getString("agentId"), replay.getString("task"),
                replay.getString("status"), Instant.parse(replay.getString("startedAt")),
                Instant.parse(replay.getString("finishedAt")), replay.getString("summary"),
                replay.getString("errorCode"), replay.getString("errorMessage"), replay.getBooleanValue("historical"),
                replay.getBooleanValue("dataIncomplete"), history);

        assertEquals("WAITING_USER_INPUT", dto.getStatus());
        assertEquals(5, dto.getEvents().size());
        assertEquals("RUN_WAITING_USER_INPUT",
                dto.getEvents().get(dto.getEvents().size() - 1).getEventType());
    }

    @Test
    public void unknownOptionalFieldsAreIgnoredButUnknownSchemaVersionIsRejected() throws Exception {
        JSONObject completed = readEvent("run-completed.json");
        assertTrue("样例本身带未知可选字段，用于证明前向兼容",
                completed.containsKey("unknownOptionalField"));
        assertEquals("RUN_COMPLETED", completed.getString("eventType"));

        try {
            new RuntimeEvent("v2", "evt-unknown", 1, RuntimeEventType.RUN_STARTED, Instant.now(),
                    "sess", "run", "req", "agent", new RunStartedPayload("RUNNING", "future"));
            fail("未知 schemaVersion 必须被拒绝");
        } catch (IllegalArgumentException expected) {
            assertTrue(expected.getMessage().contains("schema version"));
        }
    }

    @Test
    public void samplesContainNoSecretsOrStorageLocations() throws Exception {
        for (String file : EVENT_SAMPLES) {
            assertSafe(file, JSON.parseObject(readText(file)));
        }
        assertSafe("replay-v1-pre-hitl.json", JSON.parseObject(readText("replay-v1-pre-hitl.json")));
        assertSafe("run-created.json", JSON.parseObject(readText("run-created.json")));
    }

    @Test
    public void runCreatedHandshakeUsesSameRunIdentityAsFirstEvent() throws Exception {
        JSONObject handshake = JSON.parseObject(readText("run-created.json"));
        assertEquals("run-created-handshake", handshake.getString("kind"));
        JSONObject run = handshake.getJSONObject("run");
        JSONObject first = readEvent(handshake.getString("firstEventFile"));
        assertEquals(run.getString("runId"), first.getString("runId"));
        assertEquals(run.getString("sessionId"), first.getString("sessionId"));
        assertEquals(run.getString("requestId"), first.getString("requestId"));
        assertEquals(run.getString("agentId"), first.getString("agentId"));
        assertEquals(run.getString("runId"), handshake.getJSONObject("headers").getString("X-Run-Id"));
    }

    private void assertEnvelope(JSONObject json, String source) {
        for (String field : List.of("schemaVersion", "eventId", "occurredAt", "eventType",
                "sessionId", "runId", "requestId", "agentId", "payload")) {
            assertTrue(source + " missing " + field, json.containsKey(field) && json.get(field) != null);
        }
        assertFalse(source + " blank eventId", json.getString("eventId").isBlank());
        assertFalse(source + " blank sessionId", json.getString("sessionId").isBlank());
        assertFalse(source + " blank runId", json.getString("runId").isBlank());
        assertFalse(source + " blank requestId", json.getString("requestId").isBlank());
        assertFalse(source + " blank agentId", json.getString("agentId").isBlank());
    }

    private void assertSafe(String source, Object node) {
        if (node instanceof JSONObject object) {
            for (Map.Entry<String, Object> entry : object.entrySet()) {
                String key = entry.getKey().toLowerCase(Locale.ROOT);
                for (String forbidden : List.of("token", "storagekey", "storageref", "downloadurl",
                        "previewurl", "password", "secret", "authorization")) {
                    assertFalse(source + " leaks key " + entry.getKey(), key.contains(forbidden));
                }
                assertSafe(source, entry.getValue());
            }
        } else if (node instanceof JSONArray array) {
            for (Object item : array) assertSafe(source, item);
        } else if (node instanceof String text) {
            assertFalse(source + " leaks local path", text.contains("C:\\") || text.contains("/home/"));
        }
    }

    private JSONObject payload(String file) throws IOException {
        return readEvent(file).getJSONObject("payload");
    }

    private JSONObject readEvent(String file) throws IOException {
        return JSON.parseObject(readText(file));
    }

    private String readText(String file) throws IOException {
        return Files.readString(contractsDir().resolve(file), StandardCharsets.UTF_8);
    }

    private static RuntimeHistoryEventDTO toHistoryEvent(JSONObject json) {
        return new RuntimeHistoryEventDTO(json.getString("schemaVersion"), json.getString("eventId"),
                json.getLongValue("sequence"), json.getString("eventType"),
                Instant.parse(json.getString("occurredAt")), json.getString("sessionId"),
                json.getString("runId"), json.getString("requestId"), json.getString("agentId"),
                json.getJSONObject("payload"));
    }

    /** 唯一源在 docs/contracts；Maven 运行目录为模块目录，兼容从仓库根目录直接运行。 */
    private static Path contractsDir() {
        Path fromModule = Paths.get("..", "docs", "contracts", "runtime-event-v1");
        if (Files.isDirectory(fromModule)) return fromModule;
        Path fromRoot = Paths.get("docs", "contracts", "runtime-event-v1");
        assertTrue("contracts dir not found: " + fromRoot.toAbsolutePath(), Files.isDirectory(fromRoot));
        return fromRoot;
    }
}
