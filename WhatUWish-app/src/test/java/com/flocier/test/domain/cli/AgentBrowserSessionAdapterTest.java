package com.flocier.test.domain.cli;

import com.flocier.domain.agent.adapter.port.AgentBrowserSession;
import com.flocier.infrastructure.adapter.port.AgentBrowserSessionAdapter;
import com.flocier.infrastructure.adapter.repository.mysql.AgentBrowserSessionPersistenceService;
import com.flocier.infrastructure.dao.IAiAgentBrowserSessionDao;
import com.flocier.types.agent.config.AgentBrowserProperties;
import com.flocier.infrastructure.dao.po.AiAgentBrowserSession;
import org.junit.Test;

import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.Assert.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

public class AgentBrowserSessionAdapterTest {
    @Test public void missingKeyDoesNotUseDatabaseOrKernel() {
        AgentBrowserProperties properties = new AgentBrowserProperties();
        IAiAgentBrowserSessionDao dao = mock(IAiAgentBrowserSessionDao.class);
        AgentBrowserSessionAdapter.AgentBrowserHttpClient http = mock(AgentBrowserSessionAdapter.AgentBrowserHttpClient.class);
        AgentBrowserSessionAdapter adapter = new AgentBrowserSessionAdapter(properties, dao, http);
        assertFalse(adapter.isConfigured());
        try { adapter.resolveForUser("local-developer"); fail("expected disabled session"); }
        catch (IllegalStateException expected) { assertFalse(expected.getMessage().contains("secret")); }
        verifyNoInteractions(dao, http);
    }

    @Test public void firstResolveCreatesStableMappingWithoutPersistingCdp() {
        AgentBrowserProperties properties = new AgentBrowserProperties();
        properties.setEnabled(true);
        properties.setApiKey("test-key");
        IAiAgentBrowserSessionDao dao = mock(IAiAgentBrowserSessionDao.class);
        AgentBrowserSessionPersistenceService persistence = mock(AgentBrowserSessionPersistenceService.class);
        AgentBrowserSessionAdapter.AgentBrowserHttpClient http = mock(AgentBrowserSessionAdapter.AgentBrowserHttpClient.class);
        when(http.createBrowser(anyString(), anyInt(), eq(false), eq("agent"), eq(false)))
                .thenReturn(new AgentBrowserSessionAdapter.AgentBrowserHttpResponse(200,
                        "{\"session_id\":\"remote-1\",\"name\":\"rb-test\",\"cdp_ws_url\":\"wss://kernel/cdp\",\"browser_live_view_url\":\"https://kernel/live\"}"));
        AgentBrowserSessionAdapter adapter = new AgentBrowserSessionAdapter(properties, dao, persistence, http);
        AgentBrowserSession session = adapter.resolveForUser("local-developer");
        assertEquals("remote-1", session.getAgentSessionId());
        assertEquals("wss://kernel/cdp", session.getCdpWsUrl());
        verify(persistence).upsertMapping(eq("local-developer"), eq("remote-1"), eq("rb-test"), any());
    }

    @Test
    public void missingKeyErrorDoesNotExposeKeyOrTouchDatabase() {
        AgentBrowserProperties properties = new AgentBrowserProperties();
        properties.setEnabled(true);
        properties.setApiKey("");
        IAiAgentBrowserSessionDao dao = mock(IAiAgentBrowserSessionDao.class);
        AgentBrowserSessionAdapter.AgentBrowserHttpClient http = mock(AgentBrowserSessionAdapter.AgentBrowserHttpClient.class);
        AgentBrowserSessionAdapter adapter = new AgentBrowserSessionAdapter(properties, dao, http);

        try {
            adapter.resolveForUser("user-a");
            fail("expected disabled session");
        } catch (IllegalStateException expected) {
            assertFalse(expected.getMessage().contains("KERNEL_API_KEY"));
            assertFalse(expected.getMessage().contains("api-key"));
        }
        verifyNoInteractions(dao, http);
    }

    @Test
    public void mapsDifferentUsersToDifferentStableBrowsers() {
        AgentBrowserProperties properties = configuredProperties();
        IAiAgentBrowserSessionDao dao = mock(IAiAgentBrowserSessionDao.class);
        when(dao.queryByOwnerKeyAndUser(anyString(), anyString())).thenReturn(null);
        AgentBrowserSessionPersistenceService persistence = mock(AgentBrowserSessionPersistenceService.class);
        AgentBrowserSessionAdapter.AgentBrowserHttpClient http = mock(AgentBrowserSessionAdapter.AgentBrowserHttpClient.class);
        Set<String> createdNames = new HashSet<>();
        when(http.createBrowser(anyString(), anyInt(), eq(false), eq("agent"), eq(false))).thenAnswer(call -> {
            String name = call.getArgument(0, String.class);
            createdNames.add(name);
            return new AgentBrowserSessionAdapter.AgentBrowserHttpResponse(200,
                    "{\"session_id\":\"remote-" + name + "\",\"name\":\"" + name + "\",\"cdp_ws_url\":\"wss://kernel/" + name + "\"}");
        });
        AgentBrowserSessionAdapter adapter = new AgentBrowserSessionAdapter(properties, dao, persistence, http);

        AgentBrowserSession a = adapter.resolveForUser("user-a");
        AgentBrowserSession b = adapter.resolveForUser("user-b");

        assertEquals(2, createdNames.size());
        assertNotEquals(a.getAgentBrowserName(), b.getAgentBrowserName());
        assertNotEquals(a.getAgentSessionId(), b.getAgentSessionId());
        assertNotEquals(a.getCdpWsUrl(), b.getCdpWsUrl());
        verify(persistence).upsertMapping(eq("user-a"), startsWith("remote-"), anyString(), any());
        verify(persistence).upsertMapping(eq("user-b"), startsWith("remote-"), anyString(), any());
    }

    @Test
    public void lostRemoteSessionIsRecreatedAndFlagged() {
        AgentBrowserProperties properties = configuredProperties();
        IAiAgentBrowserSessionDao dao = mock(IAiAgentBrowserSessionDao.class);
        AiAgentBrowserSession row = new AiAgentBrowserSession();
        row.setOwnerKey("user-a");
        row.setUserId("user-a");
        row.setAgentSessionId("gone-session");
        row.setAgentBrowserName("rb-gone");
        when(dao.queryByOwnerKeyAndUser("user-a", "user-a")).thenReturn(row);
        AgentBrowserSessionPersistenceService persistence = mock(AgentBrowserSessionPersistenceService.class);
        AgentBrowserSessionAdapter.AgentBrowserHttpClient http = mock(AgentBrowserSessionAdapter.AgentBrowserHttpClient.class);
        when(http.getBrowser("gone-session")).thenReturn(new AgentBrowserSessionAdapter.AgentBrowserHttpResponse(404, "{}"));
        when(http.getBrowser("rb-gone")).thenReturn(new AgentBrowserSessionAdapter.AgentBrowserHttpResponse(404, "{}"));
        when(http.createBrowser(anyString(), anyInt(), eq(false), eq("agent"), eq(false)))
                .thenReturn(new AgentBrowserSessionAdapter.AgentBrowserHttpResponse(200,
                        "{\"session_id\":\"remote-new\",\"name\":\"rb-new\",\"cdp_ws_url\":\"wss://kernel/new\"}"));
        AgentBrowserSessionAdapter adapter = new AgentBrowserSessionAdapter(properties, dao, persistence, http);

        AgentBrowserSession session = adapter.resolveForUser("user-a");

        assertTrue(session.isReconstructed());
        assertEquals("remote-new", session.getAgentSessionId());
        assertEquals("wss://kernel/new", session.getCdpWsUrl());
        verify(persistence).upsertMapping(eq("user-a"), eq("remote-new"), eq("rb-new"), any());
    }

    @Test
    public void kernelErrorIsRedactedBeforePropagation() {
        AgentBrowserProperties properties = configuredProperties();
        properties.setApiKey("kernel-secret-value");
        IAiAgentBrowserSessionDao dao = mock(IAiAgentBrowserSessionDao.class);
        when(dao.queryByOwnerKeyAndUser(anyString(), anyString())).thenReturn(null);
        AgentBrowserSessionPersistenceService persistence = mock(AgentBrowserSessionPersistenceService.class);
        AgentBrowserSessionAdapter.AgentBrowserHttpClient http = mock(AgentBrowserSessionAdapter.AgentBrowserHttpClient.class);
        when(http.createBrowser(anyString(), anyInt(), eq(false), eq("agent"), eq(false)))
                .thenThrow(new IllegalStateException("upstream rejected kernel-secret-value"));
        AgentBrowserSessionAdapter adapter = new AgentBrowserSessionAdapter(properties, dao, persistence, http);

        try {
            adapter.resolveForUser("user-a");
            fail("expected sanitized failure");
        } catch (IllegalStateException expected) {
            assertFalse(expected.getMessage().contains("kernel-secret-value"));
            assertTrue(expected.getMessage().contains("resolveForUser failed"));
        }
    }

    private static AgentBrowserProperties configuredProperties() {
        AgentBrowserProperties properties = new AgentBrowserProperties();
        properties.setEnabled(true);
        properties.setApiKey("test-key");
        return properties;
    }
}
