package com.flocier.test.domain.desktopcontrol;

import com.flocier.application.agent.desktopcontrol.DesktopControlApplicationService;
import com.flocier.domain.agent.runtime.desktopcontrol.DesktopControlRecord;
import com.flocier.domain.agent.runtime.desktopcontrol.DesktopControlStatuses;
import com.flocier.domain.agent.runtime.desktopcontrol.DesktopSessionPort;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryDesktopControlRepository;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.exception.AuthenticationException;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import static org.junit.Assert.*;
import static org.mockito.Mockito.*;

public class DesktopControlApplicationServiceTest {

    @Before
    public void bindOwner() {
        UserRequestContext.bind(new AuthenticatedUser("user-a", "auth-session", UserRole.USER));
    }

    @After
    public void cleanup() {
        UserRequestContext.clear();
    }

    @Test
    public void completeIsIdempotentAndResumeCanOnlyBeClaimedOnce() {
        InMemoryDesktopControlRepository repository = new InMemoryDesktopControlRepository();
        DesktopSessionPort desktop = mock(DesktopSessionPort.class);
        DesktopControlApplicationService service = new DesktopControlApplicationService(repository, desktop);
        repository.insert(pending("dc_test", "session-a", System.currentTimeMillis() / 1000d + 600));

        DesktopControlRecord first = service.complete("session-a", "dc_test");
        DesktopControlRecord second = service.complete("session-a", "dc_test");
        assertEquals(DesktopControlStatuses.RESUME_PENDING, first.getStatus());
        assertEquals(first.getResumeRequestId(), second.getResumeRequestId());
        assertEquals(first.getResumeRunId(), second.getResumeRunId());
        service.claimResume("session-a", first.getResumeRequestId());
        try {
            service.claimResume("session-a", first.getResumeRequestId());
            fail("同一个续跑不能再次认领");
        } catch (IllegalStateException expected) {
            assertTrue(expected.getMessage().contains("认领"));
        }
        service.finish("dc_test", true);
        assertEquals(DesktopControlStatuses.COMPLETED,
                repository.findByControlId("dc_test").orElseThrow().getStatus());
        verify(desktop, atLeastOnce()).close("request-a", "session-a", "code:session-a");
    }

    @Test
    public void rollbackResumeClaimReturnsToResumePendingAndAllowsRetry() {
        InMemoryDesktopControlRepository repository = new InMemoryDesktopControlRepository();
        DesktopControlApplicationService service =
                new DesktopControlApplicationService(repository, mock(DesktopSessionPort.class));
        repository.insert(pending("dc_retry", "session-a", System.currentTimeMillis() / 1000d + 600));

        DesktopControlRecord prepared = service.complete("session-a", "dc_retry");
        service.claimResume("session-a", prepared.getResumeRequestId());
        assertEquals(DesktopControlStatuses.RESUMING,
                repository.findByControlId("dc_retry").orElseThrow().getStatus());

        assertFalse(service.rollbackResumeClaim("dc_missing"));
        assertTrue(service.rollbackResumeClaim("dc_retry"));
        assertEquals(DesktopControlStatuses.RESUME_PENDING,
                repository.findByControlId("dc_retry").orElseThrow().getStatus());

        // 回滚后同一续跑标识必须可以再次认领。
        service.claimResume("session-a", prepared.getResumeRequestId());
        assertEquals(DesktopControlStatuses.RESUMING,
                repository.findByControlId("dc_retry").orElseThrow().getStatus());
    }

    @Test
    public void crossSessionAndExpiredRequestsCannotResume() {
        InMemoryDesktopControlRepository repository = new InMemoryDesktopControlRepository();
        DesktopControlApplicationService service = new DesktopControlApplicationService(repository, mock(DesktopSessionPort.class));
        repository.insert(pending("dc_expired", "session-a", System.currentTimeMillis() / 1000d - 1));
        try {
            service.complete("session-b", "dc_expired");
            fail("跨会话不应允许完成");
        } catch (IllegalArgumentException expected) {
            assertEquals("会话不匹配", expected.getMessage());
        }
        try {
            service.complete("session-a", "dc_expired");
            fail("过期接管不应允许完成");
        } catch (IllegalStateException expected) {
            assertEquals(DesktopControlStatuses.EXPIRED,
                    repository.findByControlId("dc_expired").orElseThrow().getStatus());
        }
    }

    @Test
    public void crossUserCannotReadOrChangeDesktopControl() {
        InMemoryDesktopControlRepository repository = new InMemoryDesktopControlRepository();
        DesktopControlApplicationService service =
                new DesktopControlApplicationService(repository, mock(DesktopSessionPort.class));
        repository.insert(pending("dc_owned", "session-a", System.currentTimeMillis() / 1000d + 600));

        UserRequestContext.bind(new AuthenticatedUser("user-b", "auth-b", UserRole.USER));
        assertDenied(() -> service.list("session-a"));
        assertDenied(() -> service.complete("session-a", "dc_owned"));
        assertEquals(DesktopControlStatuses.PENDING,
                repository.findByControlId("dc_owned").orElseThrow().getStatus());

        UserRequestContext.bind(new AuthenticatedUser("user-a", "auth-a", UserRole.USER));
        service.complete("session-a", "dc_owned");
        String resumeRequestId = repository.findByControlId("dc_owned").orElseThrow().getResumeRequestId();
        UserRequestContext.bind(new AuthenticatedUser("user-b", "auth-b", UserRole.USER));
        assertDenied(() -> service.requireResume(resumeRequestId));
        assertDenied(() -> service.claimResume("session-a", resumeRequestId));
        assertEquals(DesktopControlStatuses.RESUME_PENDING,
                repository.findByControlId("dc_owned").orElseThrow().getStatus());
    }

    @Test
    public void adminCannotReadOrChangeAnotherUsersDesktopControl() {
        InMemoryDesktopControlRepository repository = new InMemoryDesktopControlRepository();
        DesktopControlApplicationService service =
                new DesktopControlApplicationService(repository, mock(DesktopSessionPort.class));
        repository.insert(pending("dc_owned", "session-a", System.currentTimeMillis() / 1000d + 600));

        UserRequestContext.bind(new AuthenticatedUser("admin", "auth-admin", UserRole.ADMIN));
        assertDenied(() -> service.list("session-a"));
        assertDenied(() -> service.complete("session-a", "dc_owned"));
        assertEquals(DesktopControlStatuses.PENDING,
                repository.findByControlId("dc_owned").orElseThrow().getStatus());
    }

    @Test
    public void legacyDesktopControlIsVisibleOnlyToAdmin() {
        InMemoryDesktopControlRepository repository = new InMemoryDesktopControlRepository();
        DesktopControlApplicationService service =
                new DesktopControlApplicationService(repository, mock(DesktopSessionPort.class));
        DesktopControlRecord legacy = pending("dc_legacy", "session-legacy", System.currentTimeMillis() / 1000d + 600);
        legacy.setUserId(null);
        repository.insert(legacy);

        assertDenied(() -> service.list("session-legacy"));
        assertDenied(() -> service.complete("session-legacy", "dc_legacy"));

        UserRequestContext.bind(new AuthenticatedUser("admin", "auth-admin", UserRole.ADMIN));
        assertEquals("dc_legacy", service.list("session-legacy").get(0).getControlId());
        assertEquals(DesktopControlStatuses.RESUME_PENDING, service.complete("session-legacy", "dc_legacy").getStatus());
    }

    @Test
    public void desktopControlRequiresAuthentication() {
        InMemoryDesktopControlRepository repository = new InMemoryDesktopControlRepository();
        DesktopControlApplicationService service =
                new DesktopControlApplicationService(repository, mock(DesktopSessionPort.class));
        repository.insert(pending("dc_owned", "session-a", System.currentTimeMillis() / 1000d + 600));
        UserRequestContext.clear();

        try {
            service.list("session-a");
            fail("未登录不应读取桌面接管");
        } catch (AuthenticationException expected) {
            assertEquals("UNAUTHENTICATED", expected.getCode());
        }
    }

    private void assertDenied(ThrowingRunnable action) {
        try {
            action.run();
            fail("预期桌面接管访问被拒绝");
        } catch (ResourceAccessDeniedException expected) {
            assertEquals("RESOURCE_NOT_FOUND", expected.getCode());
        } catch (Exception unexpected) {
            throw new AssertionError("预期 ResourceAccessDeniedException", unexpected);
        }
    }

    private interface ThrowingRunnable {
        void run() throws Exception;
    }

    private DesktopControlRecord pending(String id, String sessionId, double holdUntil) {
        DesktopControlRecord record = new DesktopControlRecord();
        record.setControlId(id);
        record.setSessionId(sessionId);
        record.setUserId("user-a");
        record.setSourceRequestId("request-a");
        record.setOwnerKey("code:" + sessionId);
        record.setHoldUntil(holdUntil);
        record.setStatus(DesktopControlStatuses.PENDING);
        return record;
    }
}
