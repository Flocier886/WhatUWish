package com.flocier.test.domain.supersede;

import com.flocier.application.agent.runtimeevent.history.RuntimeHistoryReplayAssembler;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeHistoryEventDTO;
import com.flocier.domain.agent.ledger.model.entity.LedgerRunQueryEntity;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.service.ExecutionLedgerReadService;
import com.flocier.domain.agent.ledger.service.LedgerQueryService;
import com.flocier.domain.agent.ledger.service.replay.rich.RichRuntimeReplayProjectorRegistry;
import com.flocier.domain.agent.runtime.event.RunSupersededPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.event.RuntimeReplayAssembler;
import com.flocier.domain.agent.runtime.event.RuntimeReplayEventMapper;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryArtifactLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryConversationFileRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryLlmInvocationLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryRunLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemorySessionLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryToolInvocationLedgerRepository;
import org.junit.Test;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/** T-20261212-137：默认历史/模型上下文排除被替代 Run；显式视图与回放仍可读取。 */
public class RunSupersessionFilteringTest {

    @Test
    public void repositoryDefaultViewExcludesSupersededAndExplicitViewIncludesIt() {
        InMemoryRunLedgerRepository runs = new InMemoryRunLedgerRepository();
        runs.save(run("run-1", 10, null));
        runs.save(run("run-2", 20, Instant.EPOCH.plusSeconds(30)));

        assertEquals(List.of("run-1"), runs.findActiveBySessionId("session-1", 10).stream()
                .map(RunLedgerEntity::getRunId).toList());
        assertEquals(List.of("run-2", "run-1"), runs.findBySessionId("session-1", 10).stream()
                .map(RunLedgerEntity::getRunId).toList());
        assertEquals(Integer.valueOf(1), runs.countBySessionId("session-1").getRunCount());
    }

    @Test
    public void modelContextReadServiceExcludesSupersededRuns() {
        InMemoryRunLedgerRepository runs = new InMemoryRunLedgerRepository();
        runs.save(run("run-1", 10, null));
        runs.save(run("run-2", 20, Instant.EPOCH.plusSeconds(30)));
        ExecutionLedgerReadService service = new ExecutionLedgerReadService(runs,
                new InMemoryLlmInvocationLedgerRepository(),
                new InMemoryToolInvocationLedgerRepository(),
                new InMemoryArtifactLedgerRepository());

        assertEquals(List.of("run-1"), service.readSession("session-1", 10).getRuns().stream()
                .map(view -> view.getRun().getRunId()).toList());
    }

    @Test
    public void ledgerQueryDefaultsToActiveAndHonorsIncludeSuperseded() {
        InMemoryRunLedgerRepository runs = new InMemoryRunLedgerRepository();
        runs.save(run("run-1", 10, null));
        runs.save(run("run-2", 20, Instant.EPOCH.plusSeconds(30)));
        LedgerQueryService service = new LedgerQueryService(new InMemorySessionLedgerRepository(), runs,
                new InMemoryLlmInvocationLedgerRepository(), new InMemoryToolInvocationLedgerRepository(),
                new InMemoryArtifactLedgerRepository());

        assertEquals(List.of("run-1"), service.queryRuns(LedgerRunQueryEntity.builder()
                .sessionId("session-1").limit(10).build()).stream().map(RunLedgerEntity::getRunId).toList());
        assertEquals(List.of("run-2", "run-1"), service.queryRuns(LedgerRunQueryEntity.builder()
                .sessionId("session-1").limit(10).includeSuperseded(true).build()).stream()
                .map(RunLedgerEntity::getRunId).toList());
    }

    @Test
    public void replayOfHiddenRunStillContainsItsFactsAndSupersededEvent() {
        RunLedgerEntity hidden = run("run-1", 10, Instant.EPOCH.plusSeconds(30));
        hidden.setSupersededByRunId("run-2");
        hidden.setSupersedeMode("EDIT");
        RuntimeHistoryReplayAssembler assembler = new RuntimeHistoryReplayAssembler(
                new RuntimeReplayEventMapper(),
                new RichRuntimeReplayProjectorRegistry(List.of()),
                new RuntimeReplayAssembler(),
                new InMemoryArtifactLedgerRepository(),
                new InMemoryConversationFileRepository());

        var replay = assembler.toRun(hidden, null, false, List.of());

        assertTrue(replay.getEvents().stream().anyMatch(event ->
                RuntimeEventType.RUN_COMPLETED.name().equals(event.getEventType())));
        RuntimeHistoryEventDTO superseded = replay.getEvents().stream()
                .filter(event -> RuntimeEventType.RUN_SUPERSEDED.name().equals(event.getEventType()))
                .findFirst().orElse(null);
        assertNotNull(superseded);
        RunSupersededPayload payload = (RunSupersededPayload) superseded.getPayload();
        assertEquals("run-1", payload.getRunId());
        assertEquals("run-2", payload.getSupersededByRunId());
        assertEquals("EDIT", payload.getMode());
        assertEquals(replay.getEvents().size(), (int) superseded.getSequence());
    }

    private RunLedgerEntity run(String runId, long startedEpochSecond, Instant supersededAt) {
        return RunLedgerEntity.builder()
                .runId(runId)
                .sessionId("session-1")
                .requestId("request-" + runId)
                .agentId("react-runtime")
                .userId("user-1")
                .status("COMPLETED")
                .queryText("question-" + runId)
                .summary("summary-" + runId)
                .startedAt(Instant.EPOCH.plusSeconds(startedEpochSecond))
                .finishedAt(Instant.EPOCH.plusSeconds(startedEpochSecond + 1))
                .createdAt(Instant.EPOCH.plusSeconds(startedEpochSecond))
                .updatedAt(Instant.EPOCH.plusSeconds(startedEpochSecond))
                .supersededAt(supersededAt)
                .ext(new LinkedHashMap<>())
                .build();
    }
}
