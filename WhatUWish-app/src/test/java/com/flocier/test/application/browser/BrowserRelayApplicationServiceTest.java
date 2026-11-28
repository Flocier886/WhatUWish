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

    private record FakeConnection(String userId, String id) implements BrowserRelayConnection {
        @Override public boolean isOpen() { return true; }
        @Override public void send(BrowserCommand command) { }
        @Override public void terminate() { }
    }
}
