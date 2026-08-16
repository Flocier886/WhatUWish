package com.flocier.domain.agent.runtime.agent.tool.rich.deepsearch;

import com.alibaba.fastjson.JSON;
import com.flocier.domain.agent.runtime.event.RuntimeEvent;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.event.ToolProgressPayload;
import com.flocier.domain.ledger.adapter.repository.IRuntimeEventLedgerRepository;
import com.flocier.domain.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.ledger.model.entity.RuntimeEventLedgerEntity;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.apache.commons.lang3.StringUtils;
import org.springframework.stereotype.Component;

/** 将已提交的 DeepSearch 过程事实投影为安全的历史 Runtime Event。 */
@Component
@RequiredArgsConstructor
public class DeepSearchRuntimeReplayProjector {

    private static final String TOOL_NAME = "deep_search_tool";

    private final IRuntimeEventLedgerRepository runtimeEventLedgerRepository;
    private final DeepSearchPresentationMapper presentationMapper;

    public DeepSearchRuntimeReplayProjection project(RunLedgerEntity run) {
        if (run == null || StringUtils.isBlank(run.getRunId())) {
            return new DeepSearchRuntimeReplayProjection(List.of(), true);
        }
        List<RuntimeEvent> events = new ArrayList<>();
        boolean incomplete = false;
        for (RuntimeEventLedgerEntity fact : runtimeEventLedgerRepository
                .findByRunIdOrderByInvocationAndSequenceNo(run.getRunId())) {
            if (fact == null || StringUtils.isBlank(fact.getRuntimeEventId())
                    || StringUtils.isBlank(fact.getToolInvocationId())) {
                incomplete = true;
                continue;
            }
            try {
                events.add(toEvent(run, fact));
            } catch (RuntimeException ignored) {
                events.add(unavailableEvent(run, fact));
                incomplete = true;
            }
        }
        return new DeepSearchRuntimeReplayProjection(List.copyOf(events), incomplete);
    }

    @SuppressWarnings("unchecked")
    private RuntimeEvent toEvent(RunLedgerEntity run, RuntimeEventLedgerEntity fact) {
        Map<String, Object> data = JSON.parseObject(fact.getPayloadJson(), Map.class);
        DeepSearchPresentationMapper.DeepSearchPresentation presentation = presentationMapper.restore(
                fact.getPresentationKind(),
                fact.getPayloadSchemaVersion(),
                data == null ? Map.of() : data
        );
        return event(run, fact, presentation.kind(), presentation.schemaVersion(), presentation.data());
    }

    private RuntimeEvent unavailableEvent(RunLedgerEntity run, RuntimeEventLedgerEntity fact) {
        return event(
                run,
                fact,
                "deep_search.presentation_unavailable.v1",
                "1",
                Map.of("reason", "历史过程详情不符合当前展示协议")
        );
    }

    private RuntimeEvent event(
            RunLedgerEntity run,
            RuntimeEventLedgerEntity fact,
            String presentationKind,
            String presentationSchemaVersion,
            Map<String, Object> presentationData
    ) {
        ToolProgressPayload payload = new ToolProgressPayload(
                fact.getRuntimeEventId(),
                fact.getToolInvocationId(),
                TOOL_NAME,
                fact.getSequenceNo(),
                fact.getStage(),
                fact.getStatus(),
                StringUtils.defaultIfBlank(fact.getMessage(), "DeepSearch 过程已记录"),
                fact.getArtifactId(),
                presentationKind,
                presentationSchemaVersion,
                presentationData
        );
        return new RuntimeEvent(
                RuntimeEvent.SCHEMA_VERSION_V1,
                fact.getRuntimeEventId(),
                1,
                RuntimeEventType.TOOL_PROGRESS,
                occurredAt(fact),
                run.getSessionId(),
                run.getRunId(),
                run.getRequestId(),
                run.getAgentId(),
                payload
        );
    }

    private Instant occurredAt(RuntimeEventLedgerEntity fact) {
        if (fact.getOccurredAt() != null) {
            return fact.getOccurredAt();
        }
        if (fact.getRecordedAt() != null) {
            return fact.getRecordedAt();
        }
        return Instant.EPOCH;
    }

    public static final class DeepSearchRuntimeReplayProjection {
        private final List<RuntimeEvent> events;
        private final boolean dataIncomplete;

        public DeepSearchRuntimeReplayProjection(List<RuntimeEvent> events, boolean dataIncomplete) {
            this.events = events;
            this.dataIncomplete = dataIncomplete;
        }

        public List<RuntimeEvent> events() {
            return events;
        }

        public boolean dataIncomplete() {
            return dataIncomplete;
        }
    }
}
