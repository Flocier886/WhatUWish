package com.flocier.test.trigger;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.flocier.application.agent.browser.BrowserRelayApplicationService;
import com.flocier.domain.agent.browser.model.BrowserCommand;
import com.flocier.domain.agent.browser.model.BrowserRelayConnection;
import com.flocier.domain.agent.browser.model.BrowserRelayInboundMessage;
import com.flocier.trigger.http.browser.BrowserRelayHub;
import org.junit.Test;
import org.mockito.ArgumentCaptor;
import org.slf4j.LoggerFactory;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;

import java.time.Duration;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.Assert.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/** T-510：relay 心跳应答 pong、扩展 log 帧脱敏落日志与非法帧边界。 */
public class BrowserRelayHubTest {

    @Test
    public void pingRepliesPongOnSameSessionAndKeepsHeartbeatSemantics() throws Exception {
        BrowserRelayApplicationService service = mock(BrowserRelayApplicationService.class);
        BrowserRelayHub hub = new BrowserRelayHub(service);
        WebSocketSession session = session("user-a", "conn-a");

        hub.onText(session, "{\"type\":\"ping\",\"ts\":1730000000123}");

        ArgumentCaptor<TextMessage> sent = ArgumentCaptor.forClass(TextMessage.class);
        verify(session).sendMessage(sent.capture());
        String pong = sent.getValue().getPayload();
        assertTrue(pong, pong.contains("\"type\":\"pong\""));
        assertTrue(pong, pong.contains("\"ts\":1730000000123"));
        verify(service).accept(any(BrowserRelayInboundMessage.class));

        // 非 ping 帧不回 pong。
        WebSocketSession other = session("user-a", "conn-b");
        hub.onText(other, "{\"type\":\"hello\"}");
        verify(other, never()).sendMessage(any());
    }

    @Test
    public void pongAndCommandSendAreSerializedOnSameSessionMonitor() throws Exception {
        BrowserRelayApplicationService service = mock(BrowserRelayApplicationService.class);
        BrowserRelayHub hub = new BrowserRelayHub(service);
        WebSocketSession session = session("user-a", "conn-a");

        AtomicInteger activeSends = new AtomicInteger();
        AtomicInteger maxConcurrentSends = new AtomicInteger();
        AtomicInteger totalSends = new AtomicInteger();
        CountDownLatch firstSendEntered = new CountDownLatch(1);
        List<String> frames = Collections.synchronizedList(new ArrayList<>());
        doAnswer(invocation -> {
            int active = activeSends.incrementAndGet();
            maxConcurrentSends.accumulateAndGet(active, Math::max);
            totalSends.incrementAndGet();
            frames.add(((TextMessage) invocation.getArgument(0)).getPayload());
            firstSendEntered.countDown();
            Thread.sleep(120L);
            activeSends.decrementAndGet();
            return null;
        }).when(session).sendMessage(any(TextMessage.class));

        hub.register("user-a", session);
        ArgumentCaptor<BrowserRelayConnection> connectionCaptor = ArgumentCaptor.forClass(BrowserRelayConnection.class);
        verify(service).registerConnection(eq("user-a"), connectionCaptor.capture());
        BrowserRelayConnection connection = connectionCaptor.getValue();

        ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            Future<?> commandSend = executor.submit(() -> {
                connection.send(BrowserCommand.of("user-a", "tabs", Map.of("id", "rpc-concurrent"), Duration.ofSeconds(1)));
                return null;
            });
            assertTrue(firstSendEntered.await(2, TimeUnit.SECONDS));
            // 第一次 sendMessage 仍在 sleep 时触发 ping 应答；若未共享 session 锁会并发进入 sendMessage。
            hub.onText(session, "{\"type\":\"ping\",\"ts\":42}");
            commandSend.get(2, TimeUnit.SECONDS);

            assertEquals("pong 与命令发送不得并发写同一 session", 1, maxConcurrentSends.get());
            assertEquals(2, totalSends.get());
            assertTrue(frames.stream().anyMatch(frame -> frame.contains("\"type\":\"pong\"")));
            assertTrue(frames.stream().anyMatch(frame -> frame.contains("\"id\":\"rpc-concurrent\"")));
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    public void logFrameIsLoggedWithLevelAndRedactedUserAndConnection() throws Exception {
        BrowserRelayApplicationService service = mock(BrowserRelayApplicationService.class);
        BrowserRelayHub hub = new BrowserRelayHub(service);
        WebSocketSession session = session("user-a", "conn-a");
        Logger logger = (Logger) LoggerFactory.getLogger(BrowserRelayHub.class);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);
        try {
            String msg = "navigate failed at https://www.bilibili.com/search?keyword=java&token=TOKEN_SECRET "
                    + "cookie=COOKIE_SECRET Authorization: Bearer BEARER_SECRET";
            String frame = "{\"type\":\"log\",\"level\":\"warn\",\"msg\":" + json(msg) + ",\"ts\":1}";
            hub.onText(session, frame);

            ILoggingEvent event = appender.list.get(0);
            assertEquals(Level.WARN, event.getLevel());
            String text = event.getFormattedMessage();
            assertTrue(text, text.contains("userId=user-a"));
            assertTrue(text, text.contains("connectionId=conn-a"));
            assertTrue(text, text.contains("level=warn"));
            assertFalse(text.contains("TOKEN_SECRET"));
            assertFalse(text.contains("COOKIE_SECRET"));
            assertFalse(text.contains("BEARER_SECRET"));
            assertFalse(text.contains("keyword=java"));
            assertFalse(text.contains("?keyword"));
            verify(service, never()).accept(any());
        } finally {
            logger.detachAppender(appender);
            appender.stop();
        }
    }

    @Test
    public void logFrameLevelDefaultsToInfoAndOversizedOrIllegalFramesDoNotThrow() {
        BrowserRelayApplicationService service = mock(BrowserRelayApplicationService.class);
        BrowserRelayHub hub = new BrowserRelayHub(service);
        WebSocketSession session = session("user-a", "conn-a");
        Logger logger = (Logger) LoggerFactory.getLogger(BrowserRelayHub.class);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);
        try {
            hub.onText(session, "{\"type\":\"log\",\"level\":\"debug\",\"msg\":\"hello\"}");
            hub.onText(session, "{\"type\":\"log\",\"level\":\"error\",\"msg\":" + json("x".repeat(2000)) + "}");
            hub.onText(session, "{not json");
            hub.onText(session, "{\"type\":\"log\"}");

            assertEquals(3, appender.list.size());
            assertEquals(Level.INFO, appender.list.get(0).getLevel());
            assertTrue(appender.list.get(0).getFormattedMessage().contains("level=info"));
            assertEquals(Level.ERROR, appender.list.get(1).getLevel());
            String oversized = appender.list.get(1).getFormattedMessage();
            assertTrue("超长 msg 需限长: " + oversized.length(), oversized.length() < 500);
            verify(service, never()).accept(any());
        } finally {
            logger.detachAppender(appender);
            appender.stop();
        }
    }

    private static WebSocketSession session(String userId, String connectionId) {
        WebSocketSession session = mock(WebSocketSession.class);
        Map<String, Object> attributes = new HashMap<>();
        attributes.put("userId", userId);
        when(session.getId()).thenReturn(connectionId);
        when(session.getAttributes()).thenReturn(attributes);
        when(session.isOpen()).thenReturn(true);
        return session;
    }

    private static String json(String value) {
        return "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\"";
    }
}
