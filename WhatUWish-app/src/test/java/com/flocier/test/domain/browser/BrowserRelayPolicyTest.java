package com.flocier.test.domain.browser;

import com.flocier.domain.agent.browser.model.BrowserCommand;
import com.flocier.domain.agent.browser.model.BrowserCommandResult;
import com.flocier.domain.agent.browser.model.BrowserRelayConnection;
import com.flocier.domain.agent.browser.model.BrowserRelayInboundMessage;
import com.flocier.domain.agent.browser.policy.BrowserRelayCommandPolicy;
import com.flocier.domain.agent.browser.policy.BrowserRelayOwnershipPolicy;
import org.junit.Test;

import java.time.Duration;
import java.util.Map;

import static org.junit.Assert.*;

/** A7/A8：命令白名单、超时上限与连接归属隔离。 */
public class BrowserRelayPolicyTest {

    private final BrowserRelayCommandPolicy commands = new BrowserRelayCommandPolicy();
    private final BrowserRelayOwnershipPolicy ownership = new BrowserRelayOwnershipPolicy();

    @Test
    public void allowsKnownBrowserActionsAndRejectsUnknownAction() {
        for (String action : new String[]{"exec", "navigate", "tabs", "cookies", "screenshot",
                "close-window", "set-file-input", "insert-text", "bind", "network-capture-start",
                "network-capture-read", "wait-download", "cdp", "frames", "lease-release"}) {
            BrowserCommand command = BrowserCommand.of("user-a", action, Map.of("id", "rpc-" + action), null);
            assertNull("action should be allowed: " + action, commands.rejection(command));
        }

        BrowserCommandResult rejected = commands.rejection(
                BrowserCommand.of("user-a", "download-everything", Map.of("id", "rpc-bad"), null));
        assertFalse(rejected.isOk());
        assertEquals("unsupported_action", rejected.getErrorCode());
    }

    @Test
    public void appliesScreenshotWaitDownloadAndDefaultCaps() {
        long now = System.currentTimeMillis();

        BrowserCommand screenshot = commands.withEffectiveTimeout(
                BrowserCommand.of("user-a", "screenshot", Map.of("id", "r1"), Duration.ofSeconds(120)), Duration.ofSeconds(60), now);
        assertEquals(30_000L, screenshot.timeout().toMillis());

        BrowserCommand waitDownload = commands.withEffectiveTimeout(
                BrowserCommand.of("user-a", "wait-download", Map.of("id", "r2", "timeoutMs", 300_000), null),
                Duration.ofSeconds(60), now);
        assertEquals(180_000L, waitDownload.timeout().toMillis());

        BrowserCommand ordinary = commands.withEffectiveTimeout(
                BrowserCommand.of("user-a", "tabs", Map.of("id", "r3"), Duration.ofSeconds(120)), Duration.ofSeconds(60), now);
        assertEquals(60_000L, ordinary.timeout().toMillis());

        BrowserCommand deadline = commands.withEffectiveTimeout(
                BrowserCommand.of("user-a", "tabs", Map.of("id", "r4"), Duration.ofSeconds(60)).withDeadlineAt(now + 500),
                Duration.ofSeconds(60), now);
        assertTrue(deadline.timeout().toMillis() <= 500L);
    }

    @Test
    public void rejectsCommandWithoutUserOrAction() {
        BrowserCommandResult noUser = commands.rejection(BrowserCommand.of("", "tabs", Map.of(), null));
        assertEquals("invalid_body", noUser.getErrorCode());

        BrowserCommandResult noAction = commands.rejection(new BrowserCommand("user-a", null, "r1", Map.of(), null, null));
        assertEquals("invalid_body", noAction.getErrorCode());
    }

    @Test
    public void ownershipRequiresMatchingUserAndNonBlankConnectionId() {
        assertTrue(ownership.owns("user-a", connection("user-a", "conn-a")));
        assertFalse(ownership.owns("user-b", connection("user-a", "conn-a")));
        assertFalse(ownership.owns("user-a", connection("user-a", " ")));
        assertFalse(ownership.owns(" ", connection("user-a", "conn-a")));
        assertFalse(ownership.owns("user-a", null));
    }

    @Test
    public void inboundIdentityAndConnectionMatchAreStrict() {
        BrowserRelayInboundMessage message = BrowserRelayInboundMessage.heartbeat("user-a", "conn-a");
        assertTrue(ownership.hasIdentity(message));
        assertTrue(ownership.matches("user-a", "conn-a", message));
        assertFalse(ownership.matches("user-b", "conn-a", message));
        assertFalse(ownership.matches("user-a", "conn-b", message));
        assertFalse(ownership.hasIdentity(null));
    }

    private static BrowserRelayConnection connection(String userId, String id) {
        return new BrowserRelayConnection() {
            @Override public String userId() { return userId; }
            @Override public String id() { return id; }
            @Override public boolean isOpen() { return true; }
            @Override public void send(BrowserCommand command) { }
            @Override public void terminate() { }
        };
    }
}
