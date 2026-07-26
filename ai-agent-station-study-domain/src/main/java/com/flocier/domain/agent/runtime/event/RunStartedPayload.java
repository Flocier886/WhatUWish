package com.flocier.domain.agent.runtime.event;

public record RunStartedPayload(String status, String task) implements RuntimeEventPayload {
}
