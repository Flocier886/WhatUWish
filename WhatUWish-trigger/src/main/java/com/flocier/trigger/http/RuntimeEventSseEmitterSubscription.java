package com.flocier.trigger.http;

import com.alibaba.fastjson.JSON;
import com.flocier.application.agent.runtimeevent.live.RuntimeEventScope;
import com.flocier.application.agent.runtimeevent.live.RuntimeEventSessionRegistry;
import com.flocier.application.agent.runtimeevent.live.RuntimeEventSubscriber;
import com.flocier.application.agent.runtimeevent.live.RuntimeEventSubscription;
import com.flocier.domain.agent.runtime.event.RuntimeEvent;
import java.time.Instant;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.atomic.AtomicBoolean;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyEmitter;

/**
 * Runtime Event v1 的 SSE 协议适配器。
 *
 * <p>SSE 帧格式与 {@link ResponseBodyEmitter} 只允许停留在 trigger 侧；case 层仅提供
 * 协议无关的订阅注册表。连接完成、超时或出错时自动释放订阅与心跳。</p>
 */
@Slf4j
final class RuntimeEventSseEmitterSubscription implements RuntimeEventSubscriber, AutoCloseable {

    private final ResponseBodyEmitter emitter;
    private final RuntimeEventSessionRegistry registry;
    private final RuntimeEventScope scope;
    private final AtomicBoolean closed = new AtomicBoolean();
    private RuntimeEventSubscription subscription;
    private ScheduledFuture<?> heartbeat;

    private RuntimeEventSseEmitterSubscription(
            ResponseBodyEmitter emitter,
            RuntimeEventSessionRegistry registry,
            RuntimeEventScope scope
    ) {
        this.emitter = emitter;
        this.registry = registry;
        this.scope = scope;
    }

    /** 建立订阅并注册生命周期回调；返回后调用方可以开始调度 Run。 */
    static RuntimeEventSseEmitterSubscription open(
            ResponseBodyEmitter emitter,
            RuntimeEventSessionRegistry registry,
            RuntimeEventScope scope
    ) {
        RuntimeEventSseEmitterSubscription adapter = new RuntimeEventSseEmitterSubscription(emitter, registry, scope);
        adapter.subscription = registry.subscribe(scope, adapter);
        emitter.onCompletion(adapter::close);
        emitter.onTimeout(adapter::close);
        emitter.onError(error -> adapter.close());
        adapter.heartbeat = registry.scheduleHeartbeat(adapter);
        return adapter;
    }

    @Override
    public void onEvent(RuntimeEvent event) throws Exception {
        if (closed.get()) return;
        emitter.send("id: " + event.getEventId() + "\n"
                + "event: runtime-event\n"
                + "data: " + JSON.toJSONString(event) + "\n\n");
        if (event.isTerminal()) close();
    }

    @Override
    public void onHeartbeat() throws Exception {
        if (!closed.get()) emitter.send(": heartbeat " + Instant.now() + "\n\n");
    }

    @Override
    public void close() {
        if (!closed.compareAndSet(false, true)) return;
        if (heartbeat != null) heartbeat.cancel(false);
        if (subscription != null) subscription.close();
        try {
            emitter.complete();
        } catch (Exception e) {
            log.debug("runtime SSE completion ignored, runId={}, reason={}", scope.getRunId(), e.getMessage());
        }
    }
}
