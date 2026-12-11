package com.flocier.application.agent.runtimeevent.live;

import com.flocier.domain.agent.ledger.adapter.repository.ISessionLedgerRepository;
import com.flocier.domain.agent.runtime.event.RunStartedPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import java.time.Instant;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

/**
 * T-119 P0 教训：构造注入必须有真实 Spring 上下文装配验证，手写 new 不算。
 *
 * <p>使用 {@link AnnotationConfigApplicationContext} 而非 ApplicationContextRunner：
 * case 测试类路径中的 wrench starter 内置了旧版 Boot {@code Configurations}，
 * 会遮蔽 {@code ApplicationContextRunner} 依赖的方法；这里验证的是容器构造注入本身。</p>
 */
class SessionEventClockAssemblyTest {

    @Test
    void registryReceivesClockAndPersistsDurableSessionSeq() {
        ISessionLedgerRepository repository = mock(ISessionLedgerRepository.class);
        try (AnnotationConfigApplicationContext context = new AnnotationConfigApplicationContext()) {
            context.registerBean(ISessionLedgerRepository.class, () -> repository);
            context.register(SessionEventClock.class, RuntimeEventSessionRegistry.class);
            context.refresh();

            assertThat(context.getBeanNamesForType(SessionEventClock.class)).hasSize(1);
            assertThat(context.getBeanNamesForType(RuntimeEventSessionRegistry.class)).hasSize(1);

            RuntimeEventSessionRegistry registry = context.getBean(RuntimeEventSessionRegistry.class);
            RuntimeEventScope scope = new RuntimeEventScope("session", "run", "request", "agent");
            registry.subscribe(scope, event -> { });

            registry.publish(new RuntimeEventDraft(RuntimeEventType.RUN_STARTED, Instant.now(),
                    "session", "run", "request", "agent", new RunStartedPayload("RUNNING", "task")));

            verify(repository).findEventSeq("session");
            verify(repository).bumpEventSeq("session", 1L);
        }
    }
}
