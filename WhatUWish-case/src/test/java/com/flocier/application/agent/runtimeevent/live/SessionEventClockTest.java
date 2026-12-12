package com.flocier.application.agent.runtimeevent.live;

import com.flocier.domain.agent.ledger.adapter.repository.ISessionLedgerRepository;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import java.util.EnumSet;
import java.util.Set;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class SessionEventClockTest {

    @Test
    void nextContinuesFromPersistedWatermark() {
        ISessionLedgerRepository repository = mock(ISessionLedgerRepository.class);
        when(repository.findEventSeq("sess-1")).thenReturn(40L);
        SessionEventClock clock = new SessionEventClock(repository);

        assertEquals(41L, clock.next("sess-1"));
        assertEquals(42L, clock.next("sess-1"));
        clock.persist("sess-1", 42L);

        verify(repository).bumpEventSeq("sess-1", 42L);
    }

    @Test
    void nextIsMonotonicAndIsolatedPerSession() {
        ISessionLedgerRepository repository = mock(ISessionLedgerRepository.class);
        when(repository.findEventSeq("sess-1")).thenReturn(7L);
        when(repository.findEventSeq("sess-2")).thenReturn(100L);
        SessionEventClock clock = new SessionEventClock(repository);

        assertEquals(8L, clock.next("sess-1"));
        assertEquals(9L, clock.next("sess-1"));
        assertEquals(101L, clock.next("sess-2"));
        assertEquals(10L, clock.next("sess-1"));
        assertEquals(11L, clock.next("sess-1"), "同会话必须严格单调递增");
    }

    @Test
    void loadFailureWarnsAndContinuesFromZero() {
        ISessionLedgerRepository repository = mock(ISessionLedgerRepository.class);
        when(repository.findEventSeq("sess-broken")).thenThrow(new IllegalStateException("db down"));
        SessionEventClock clock = new SessionEventClock(repository);

        assertEquals(1L, assertDoesNotThrow(() -> clock.next("sess-broken")));
        assertEquals(2L, clock.next("sess-broken"));
    }

    @Test
    void persistFailureDoesNotBlockPublishing() {
        ISessionLedgerRepository repository = mock(ISessionLedgerRepository.class);
        doThrow(new IllegalStateException("write down")).when(repository).bumpEventSeq("sess-1", 1L);
        SessionEventClock clock = new SessionEventClock(repository);

        assertDoesNotThrow(() -> clock.persist("sess-1", 1L));
    }

    @Test
    void durableClassifierMatchesFrozenContract() {
        Set<RuntimeEventType> durable = EnumSet.of(
                RuntimeEventType.RUN_STARTED, RuntimeEventType.RUN_COMPLETED,
                RuntimeEventType.RUN_FAILED, RuntimeEventType.RUN_CANCELLED,
                RuntimeEventType.RUN_WAITING_USER_INPUT, RuntimeEventType.RUN_SUPERSEDED,
                RuntimeEventType.TOOL_STARTED, RuntimeEventType.TOOL_RESULT,
                RuntimeEventType.LLM_RESPONSE, RuntimeEventType.LLM_REASONING,
                RuntimeEventType.ARTIFACT_CREATED, RuntimeEventType.INPUT_FILE,
                RuntimeEventType.DESKTOP_CONTROL);

        for (RuntimeEventType type : RuntimeEventType.values()) {
            assertEquals(durable.contains(type), SessionEventClock.isDurable(type), type.name());
        }
        assertTrue(SessionEventClock.isDurable(RuntimeEventType.RUN_STARTED));
        assertFalse(SessionEventClock.isDurable(RuntimeEventType.LLM_STREAM_DELTA));
        assertFalse(SessionEventClock.isDurable(RuntimeEventType.TOOL_ARGS_DELTA));
        assertFalse(SessionEventClock.isDurable(RuntimeEventType.TOOL_PROGRESS));
        assertFalse(SessionEventClock.isDurable(RuntimeEventType.RUN_STATUS));
        assertFalse(SessionEventClock.isDurable(RuntimeEventType.REPORT_CONTENT_DELTA));
        assertFalse(SessionEventClock.isDurable(null));
    }
}
