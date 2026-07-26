package com.flocier.application.agent.runtimeevent.history.dto;

import java.util.List;

public record RuntimeSessionHistoryDTO(RuntimeSessionSummaryDTO session,
                                       List<RuntimeRunReplayDTO> replays,
                                       boolean historical) {
}
