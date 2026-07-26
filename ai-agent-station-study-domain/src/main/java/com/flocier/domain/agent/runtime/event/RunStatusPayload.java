package com.flocier.domain.agent.runtime.event;

public record RunStatusPayload(String status, String message) implements RuntimeEventPayload {
}
