package com.flocier.domain.agent.runtime.event;

/** 传输无关的运行展示事件发布端口。 */
@FunctionalInterface
public interface RuntimeEventPublisher {
    void publish(RuntimeEventDraft draft);

    static RuntimeEventPublisher noop() {
        return draft -> { };
    }
}
