package com.flocier.application.agent.runtimeevent.live;

public interface RuntimeEventSubscription extends AutoCloseable {
    @Override
    void close();
}
