package com.flocier.domain.agent.runtime.event;

public record RunFailedPayload(String status, String errorCode, String errorMessage) implements RuntimeEventPayload {
}
