package com.flocier.test.domain.browser;

import com.flocier.domain.agent.browser.model.BrowserCommand;
import com.flocier.domain.agent.browser.model.BrowserRelayInboundMessage;
import com.flocier.trigger.http.browser.BrowserRelayFrameMapper;
import org.junit.Test;

import java.time.Duration;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.*;

/** A10：WebSocket 扩展帧与领域消息/命令的双向映射。 */
public class BrowserRelayFrameMapperTest {

    private final BrowserRelayFrameMapper mapper = new BrowserRelayFrameMapper();

    @Test
    public void mapsHeartbeatAndTabChangedFrames() {
        BrowserRelayInboundMessage hello = mapper.read("user-a", "conn-a", "{\"type\":\"hello\"}");
        assertEquals(BrowserRelayInboundMessage.Kind.HEARTBEAT, hello.getKind());

        BrowserRelayInboundMessage ping = mapper.read("user-a", "conn-a", "{\"type\":\"ping\"}");
        assertEquals(BrowserRelayInboundMessage.Kind.HEARTBEAT, ping.getKind());

        BrowserRelayInboundMessage tab = mapper.read("user-a", "conn-a",
                "{\"type\":\"tab.changed\",\"url\":\"https://example.com\",\"title\":\"Relay Public OK\"}");
        assertEquals(BrowserRelayInboundMessage.Kind.TAB_CHANGED, tab.getKind());
        assertEquals("https://example.com", tab.getTabMetadata().getUrl());
        assertEquals("Relay Public OK", tab.getTabMetadata().getTitle());
    }

    @Test
    public void mapsCommandResultAndNestedTabMetadata() {
        BrowserRelayInboundMessage result = mapper.read("user-a", "conn-a",
                "{\"id\":\"rpc-1\",\"ok\":true,\"data\":{\"url\":\"https://example.com/private\",\"title\":\"Relay Private OK\"}}");

        assertEquals(BrowserRelayInboundMessage.Kind.COMMAND_RESULT, result.getKind());
        assertTrue(result.getCommandResult().isOk());
        assertEquals("rpc-1", result.getCommandResult().getRpcId());
        assertEquals("Relay Private OK", result.getTabMetadata().getTitle());
    }

    @Test
    public void returnsNullForInvalidOrIdentitylessFrames() {
        assertNull(mapper.read(null, "conn-a", "{\"type\":\"hello\"}"));
        assertNull(mapper.read("user-a", null, "{\"type\":\"hello\"}"));
        assertNull(mapper.read("user-a", "conn-a", " "));
        assertNull(mapper.read("user-a", "conn-a", "{not json"));
        BrowserRelayInboundMessage emptyTab = mapper.read("user-a", "conn-a", "{\"type\":\"tab.changed\"}");
        assertEquals(BrowserRelayInboundMessage.Kind.TAB_CHANGED, emptyTab.getKind());
        assertNull(emptyTab.getTabMetadata().getUrl());
        assertNull(emptyTab.getTabMetadata().getTitle());
        assertNull(mapper.read("user-a", "conn-a", "{\"ok\":true}"));
    }

    @Test
    public void writesActionIdDeadlineAndParameters() {
        BrowserCommand command = BrowserCommand.of("user-a", "navigate",
                        Map.of("id", "rpc-1", "url", "https://example.com"), Duration.ofSeconds(5))
                .withDeadlineAt(123456789L);

        String frame = mapper.write(command);
        assertTrue(frame.contains("\"action\":\"navigate\""));
        assertTrue(frame.contains("\"id\":\"rpc-1\""));
        assertTrue(frame.contains("\"url\":\"https://example.com\""));
        assertTrue(frame.contains("\"deadlineAt\":123456789"));
    }

    @Test
    public void frameMapperDoesNotRequireRpcPrefixInArgs() {
        BrowserCommand command = BrowserCommand.of("user-a", "tabs", Map.of("id", "rpc-1"), null);
        String frame = mapper.write(command);
        assertFalse(frame.contains("opencli"));
        assertTrue(List.of("tabs").contains(command.action().value()));
    }
}
