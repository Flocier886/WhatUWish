package com.flocier.test.application.browser;

import com.flocier.application.agent.browser.BrowserPairingView;
import com.flocier.application.agent.browser.BrowserRelayApplicationService;
import com.flocier.domain.agent.adapter.port.BrowserRelaySocketPort;
import com.flocier.domain.agent.browser.model.BrowserCommand;
import com.flocier.domain.agent.browser.model.BrowserCommandResult;
import com.flocier.domain.agent.browser.model.BrowserRelayConnection;
import com.flocier.infrastructure.browserrelay.adapter.BrowserRelaySocketAdapter;
import com.flocier.types.agent.config.BrowserRelayProperties;
import org.junit.Test;

import java.time.Duration;
import java.util.Map;

import static org.junit.Assert.*;
import static org.mockito.Mockito.*;

public class BrowserRelayApplicationServiceTest {
    @Test public void pairingCanBeClaimedAndRevokedForLocalOwner() {
        BrowserRelayApplicationService service = new BrowserRelayApplicationService(new BrowserRelayProperties(), (BrowserRelaySocketPort) null);
        BrowserPairingView issued = service.createPairing("local-developer", "ws://localhost:8100/api/v1/browser/relay");
        assertEquals(6, issued.getCode().length());
        assertEquals("local-developer", service.resolveUserId(issued.getToken()));
        assertEquals(issued.getToken(), service.claim(issued.getCode()).getToken());
        service.revokeUser("local-developer");
        assertNull(service.resolveUserId(issued.getToken()));
    }

    @Test public void pairingAndConnectionsStayInTheirOwnUserScope() {
        BrowserRelayProperties properties = new BrowserRelayProperties();
        BrowserRelaySocketAdapter transport = new BrowserRelaySocketAdapter(properties);
        BrowserRelayApplicationService service = new BrowserRelayApplicationService(properties, transport);

        BrowserPairingView issued = service.createPairing("user-a", "ws://localhost:8100/api/v1/browser/relay");
        assertEquals("user-a", service.resolveUserId(issued.getToken()));
        // 另一个用户断开只影响自己，不能撤销 user-a 的配对。
        service.revokeUser("user-b");
        assertEquals("user-a", service.resolveUserId(issued.getToken()));

        // 声称 user-b 但连接实际属于 user-a：归属策略拒绝注册。
        service.registerConnection("user-b", new FakeConnection("user-a", "conn-a"));
        assertFalse(service.status("user-b").isConnected());
        assertFalse(service.status("user-a").isConnected());

        service.registerConnection("user-a", new FakeConnection("user-a", "conn-a"));
        assertTrue(service.status("user-a").isConnected());
        assertFalse(service.status("user-b").isConnected());

        // 命令只发往命令中的用户连接；user-b 没有连接时不得借用 user-a 的连接。
        BrowserCommandResult crossUser = service.execute(
                BrowserCommand.of("user-b", "tabs", Map.of("rpcId", "rpc-b"), Duration.ofSeconds(1)));
        assertFalse(crossUser.isOk());
        assertEquals("browser_offline", crossUser.getErrorCode());

        service.revokeUser("user-a");
        assertNull(service.resolveUserId(issued.getToken()));
        assertFalse(service.status("user-a").isConnected());
    }

    @Test
    public void rejectsUnknownCodeAndRevokesOnlyTargetUser() {
        BrowserRelaySocketPort socketPort = mock(BrowserRelaySocketPort.class);
        BrowserRelayApplicationService service = new BrowserRelayApplicationService(new BrowserRelayProperties(), socketPort);
        BrowserPairingView a = service.createPairing("user-a", "ws://localhost/relay");
        BrowserPairingView b = service.createPairing("user-b", "ws://localhost/relay");
        String unknownCode = "000000".equals(a.getCode()) || "000000".equals(b.getCode()) ? "999999" : "000000";

        try {
            service.claim(unknownCode);
            fail("unknown code must not be claimable");
        } catch (IllegalArgumentException expected) {
            assertTrue(expected.getMessage().contains("无效或已过期"));
        }

        service.revokeUser("user-a");
        assertNull(service.resolveUserId(a.getToken()));
        assertEquals("user-b", service.resolveUserId(b.getToken()));
        verify(socketPort).disconnect("user-a");
        verify(socketPort, never()).disconnect("user-b");
    }

    @Test
    public void expiredCodeCannotBeClaimedButTokenStillResolvesByDesign() throws Exception {
        BrowserRelayProperties properties = new BrowserRelayProperties();
        properties.setPairingTtlSeconds(1);
        BrowserRelaySocketPort socketPort = mock(BrowserRelaySocketPort.class);
        BrowserRelayApplicationService service = new BrowserRelayApplicationService(properties, socketPort);
        BrowserPairingView issued = service.createPairing("user-a", "ws://localhost/relay");

        Thread.sleep(1_100L);
        try {
            service.claim(issued.getCode());
            fail("expired code must not be claimable");
        } catch (IllegalArgumentException expected) {
            assertTrue(expected.getMessage().contains("无效或已过期"));
        }

        // D-020：短码 TTL 只约束认领；token 是重连凭据，保留到 revokeUser/进程重启，
        // purgeExpired 只清短码索引（OM-06/D022）。
        assertEquals("user-a", service.resolveUserId(issued.getToken()));
    }

    @Test
    public void purgeExpiredOnNextPairingKeepsIssuedTokenUntilExplicitRevoke() throws Exception {
        BrowserRelayProperties properties = new BrowserRelayProperties();
        properties.setPairingTtlSeconds(1);
        BrowserRelayApplicationService service = new BrowserRelayApplicationService(properties,
                (BrowserRelaySocketPort) null);
        BrowserPairingView issued = service.createPairing("user-a", "ws://localhost/relay");

        Thread.sleep(1_100L);
        // 下一次 createPairing 触发 purgeExpired；过期短码索引被清，but token 仍可解析。
        BrowserPairingView later = service.createPairing("user-b", "ws://localhost/relay");
        try {
            service.claim(issued.getCode());
            fail("expired code must not be claimable after purge");
        } catch (IllegalArgumentException expected) {
            assertTrue(expected.getMessage().contains("无效或已过期"));
        }
        assertEquals("user-a", service.resolveUserId(issued.getToken()));
        assertEquals("user-b", service.resolveUserId(later.getToken()));

        service.revokeUser("user-a");
        assertNull(service.resolveUserId(issued.getToken()));
        assertEquals("user-b", service.resolveUserId(later.getToken()));
    }

    private record FakeConnection(String userId, String id) implements BrowserRelayConnection {
        @Override public boolean isOpen() { return true; }
        @Override public void send(BrowserCommand command) { }
        @Override public void terminate() { }
    }
}
