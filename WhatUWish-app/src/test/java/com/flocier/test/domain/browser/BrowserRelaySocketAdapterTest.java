package com.flocier.test.domain.browser;

import com.flocier.domain.agent.browser.model.BrowserCommand;
import com.flocier.domain.agent.browser.model.BrowserCommandResult;
import com.flocier.domain.agent.browser.model.BrowserRelayConnection;
import com.flocier.domain.agent.browser.model.BrowserRelayInboundMessage;
import com.flocier.infrastructure.browserrelay.adapter.BrowserRelaySocketAdapter;
import com.flocier.types.agent.config.BrowserRelayProperties;
import org.junit.Test;

import java.time.Duration;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.Assert.*;

/** A12：连接替换、断开清理、迟到帧、超时 unknown 与重复 RPC ID。 */
public class BrowserRelaySocketAdapterTest {

    @Test
    public void newConnectionReplacesOldAndTerminatesIt() throws Exception {
        BrowserRelayProperties properties = new BrowserRelayProperties();
        properties.setRpcTimeoutSeconds(5);
        BrowserRelaySocketAdapter adapter = new BrowserRelaySocketAdapter(properties);
        FakeConnection first = new FakeConnection("user-a", "conn-1", true);
        FakeConnection second = new FakeConnection("user-a", "conn-2", true);
        adapter.register(first);

        ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            Future<BrowserCommandResult> pending = executor.submit(() -> adapter.execute(
                    BrowserCommand.of("user-a", "tabs", Map.of("id", "rpc-replaced"), Duration.ofSeconds(5))));
            assertTrue(first.sent.await(2, TimeUnit.SECONDS));
            adapter.register(second);

            BrowserCommandResult result = pending.get(2, TimeUnit.SECONDS);
            assertFalse(result.isOk());
            assertEquals("browser_offline", result.getErrorCode());
            assertTrue(adapter.status("user-a").isConnected());
            assertTrue(first.terminated.get());
            assertFalse(second.terminated.get());
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    public void disconnectFailsPendingRpcAndMarksOffline() throws Exception {
        BrowserRelayProperties properties = new BrowserRelayProperties();
        properties.setRpcTimeoutSeconds(5);
        BrowserRelaySocketAdapter adapter = new BrowserRelaySocketAdapter(properties);
        FakeConnection connection = new FakeConnection("user-a", "conn-1", true);
        adapter.register(connection);

        ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            Future<BrowserCommandResult> pending = executor.submit(() -> adapter.execute(
                    BrowserCommand.of("user-a", "tabs", Map.of("id", "rpc-pending"), Duration.ofSeconds(5))));
            assertTrue(connection.sent.await(2, TimeUnit.SECONDS));
            adapter.disconnect("user-a");
            BrowserCommandResult result = pending.get(2, TimeUnit.SECONDS);
            assertFalse(result.isOk());
            assertEquals("browser_offline", result.getErrorCode());
            assertFalse(adapter.status("user-a").isConnected());
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    public void unregisterOnlyAcceptsCurrentConnectionAndFailsItsPending() throws Exception {
        BrowserRelayProperties properties = new BrowserRelayProperties();
        properties.setRpcTimeoutSeconds(5);
        BrowserRelaySocketAdapter adapter = new BrowserRelaySocketAdapter(properties);
        FakeConnection connection = new FakeConnection("user-a", "conn-1", true);
        adapter.register(connection);

        ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            Future<BrowserCommandResult> pending = executor.submit(() -> adapter.execute(
                    BrowserCommand.of("user-a", "tabs", Map.of("id", "rpc-pending"), Duration.ofSeconds(5))));
            assertTrue(connection.sent.await(2, TimeUnit.SECONDS));
            adapter.unregister("user-a", "stale-conn");
            assertFalse(pending.isDone());
            adapter.unregister("user-a", "conn-1");
            BrowserCommandResult result = pending.get(2, TimeUnit.SECONDS);
            assertEquals("browser_offline", result.getErrorCode());
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    public void ignoresFramesFromReplacedConnection() throws Exception {
        BrowserRelayProperties properties = new BrowserRelayProperties();
        properties.setRpcTimeoutSeconds(5);
        BrowserRelaySocketAdapter adapter = new BrowserRelaySocketAdapter(properties);
        FakeConnection connection = new FakeConnection("user-a", "conn-1", true);
        adapter.register(connection);

        ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            Future<BrowserCommandResult> pending = executor.submit(() -> adapter.execute(
                    BrowserCommand.of("user-a", "tabs", Map.of("id", "rpc-1"), Duration.ofSeconds(5))));
            assertTrue(connection.sent.await(2, TimeUnit.SECONDS));

            adapter.accept(BrowserRelayInboundMessage.commandResult("user-a", "stale-conn",
                    BrowserCommandResult.success("rpc-1", Map.of("ignored", true))));
            assertFalse(pending.isDone());

            adapter.accept(BrowserRelayInboundMessage.commandResult("user-a", "conn-1",
                    BrowserCommandResult.success("rpc-1", Map.of("accepted", true))));
            BrowserCommandResult result = pending.get(2, TimeUnit.SECONDS);
            assertTrue(result.isOk());
            assertEquals("rpc-1", result.getRpcId());
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    public void timeoutReturnsUnknownInsteadOfSuccess() throws Exception {
        BrowserRelayProperties properties = new BrowserRelayProperties();
        properties.setRpcTimeoutSeconds(1);
        BrowserRelaySocketAdapter adapter = new BrowserRelaySocketAdapter(properties);
        FakeConnection connection = new FakeConnection("user-a", "conn-1", true);
        adapter.register(connection);

        BrowserCommandResult result = adapter.execute(
                BrowserCommand.of("user-a", "tabs", Map.of("id", "rpc-timeout"), Duration.ofMillis(300)));
        assertFalse(result.isOk());
        assertEquals("command_result_unknown", result.getErrorCode());
    }

    @Test
    public void duplicateRpcIdIsRejectedWhileFirstCallIsPending() throws Exception {
        BrowserRelayProperties properties = new BrowserRelayProperties();
        properties.setRpcTimeoutSeconds(5);
        BrowserRelaySocketAdapter adapter = new BrowserRelaySocketAdapter(properties);
        FakeConnection connection = new FakeConnection("user-a", "conn-1", true);
        adapter.register(connection);

        ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            Future<BrowserCommandResult> first = executor.submit(() -> adapter.execute(
                    BrowserCommand.of("user-a", "tabs", Map.of("id", "rpc-dup"), Duration.ofSeconds(5))));
            assertTrue(connection.sent.await(2, TimeUnit.SECONDS));

            BrowserCommandResult duplicate = adapter.execute(
                    BrowserCommand.of("user-a", "tabs", Map.of("id", "rpc-dup"), Duration.ofSeconds(5)));
            assertFalse(duplicate.isOk());
            assertEquals("duplicate_rpc_id", duplicate.getErrorCode());

            adapter.accept(BrowserRelayInboundMessage.commandResult("user-a", "conn-1",
                    BrowserCommandResult.success("rpc-dup", Map.of("first", true))));
            assertTrue(first.get(2, TimeUnit.SECONDS).isOk());
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    public void tabChangedUpdatesStatusAndHeartbeatDoesNot() {
        BrowserRelayProperties properties = new BrowserRelayProperties();
        BrowserRelaySocketAdapter adapter = new BrowserRelaySocketAdapter(properties);
        adapter.register(new FakeConnection("user-a", "conn-1", true));

        adapter.accept(BrowserRelayInboundMessage.heartbeat("user-a", "conn-1"));
        assertNull(adapter.status("user-a").getTabTitle());

        adapter.accept(BrowserRelayInboundMessage.tabChanged("user-a", "conn-1",
                new com.flocier.domain.agent.browser.model.BrowserTabMetadata("https://example.com/private", "Relay Private OK")));
        assertEquals("https://example.com/private", adapter.status("user-a").getTabUrl());
        assertEquals("Relay Private OK", adapter.status("user-a").getTabTitle());
    }

    private static final class FakeConnection implements BrowserRelayConnection {
        private final String userId;
        private final String id;
        private final boolean open;
        private final CountDownLatch sent = new CountDownLatch(1);
        private final AtomicBoolean terminated = new AtomicBoolean();
        private final AtomicReference<BrowserCommand> lastCommand = new AtomicReference<>();

        private FakeConnection(String userId, String id, boolean open) {
            this.userId = userId;
            this.id = id;
            this.open = open;
        }

        @Override public String userId() { return userId; }
        @Override public String id() { return id; }
        @Override public boolean isOpen() { return open; }

        @Override public void send(BrowserCommand command) {
            lastCommand.set(command);
            sent.countDown();
        }

        @Override public void terminate() {
            terminated.set(true);
        }
    }
}
