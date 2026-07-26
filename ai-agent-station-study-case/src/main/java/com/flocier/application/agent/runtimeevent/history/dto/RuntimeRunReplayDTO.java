package com.flocier.application.agent.runtimeevent.history.dto;

import java.time.Instant;
import java.util.List;

public record RuntimeRunReplayDTO(String runId, String sessionId, String requestId, String agentId,
                                  String task, String status, Instant startedAt, Instant finishedAt,
                                  String summary, String errorCode, String errorMessage,
                                  boolean historical, boolean dataIncomplete, List<RuntimeHistoryEventDTO> events) {
}
