package com.flocier.test.trigger;

import com.flocier.application.agent.browser.BrowserRelayApplicationService;
import com.flocier.trigger.http.browser.BrowserRelayHandshakeInterceptor;
import org.junit.Test;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.web.socket.WebSocketHandler;

import java.net.URI;
import java.util.HashMap;
import java.util.Map;

import static org.junit.Assert.*;
import static org.mockito.Mockito.*;

/** A14：握手 token 解析与拒绝；只把 userId 写入属性。 */
public class BrowserRelayHandshakeInterceptorTest {

    @Test
    public void rejectsMissingAndInvalidToken() {
        BrowserRelayApplicationService service = mock(BrowserRelayApplicationService.class);
        when(service.resolveUserId("bad-token")).thenReturn(null);
        BrowserRelayHandshakeInterceptor interceptor = new BrowserRelayHandshakeInterceptor(service);

        assertFalse(interceptor.beforeHandshake(request("ws://localhost/api/v1/browser/relay"),
                mock(ServerHttpResponse.class), mock(WebSocketHandler.class), new HashMap<>()));
        assertFalse(interceptor.beforeHandshake(request("ws://localhost/api/v1/browser/relay?token=bad-token"),
                mock(ServerHttpResponse.class), mock(WebSocketHandler.class), new HashMap<>()));
    }

    @Test
    public void writesResolvedUserIdAndNotToken() {
        BrowserRelayApplicationService service = mock(BrowserRelayApplicationService.class);
        when(service.resolveUserId("good-token")).thenReturn("user-a");
        BrowserRelayHandshakeInterceptor interceptor = new BrowserRelayHandshakeInterceptor(service);
        Map<String, Object> attributes = new HashMap<>();

        boolean accepted = interceptor.beforeHandshake(
                request("ws://localhost/api/v1/browser/relay?token=good-token"),
                mock(ServerHttpResponse.class), mock(WebSocketHandler.class), attributes);

        assertTrue(accepted);
        assertEquals("user-a", attributes.get("userId"));
        assertFalse(attributes.containsValue("good-token"));
    }

    @Test
    public void decodesPercentEncodedToken() {
        BrowserRelayApplicationService service = mock(BrowserRelayApplicationService.class);
        when(service.resolveUserId("token with space")).thenReturn("user-a");
        BrowserRelayHandshakeInterceptor interceptor = new BrowserRelayHandshakeInterceptor(service);
        Map<String, Object> attributes = new HashMap<>();

        assertTrue(interceptor.beforeHandshake(
                request("ws://localhost/api/v1/browser/relay?token=token%20with%20space"),
                mock(ServerHttpResponse.class), mock(WebSocketHandler.class), attributes));
        assertEquals("user-a", attributes.get("userId"));
    }

    private static ServerHttpRequest request(String uri) {
        ServerHttpRequest request = mock(ServerHttpRequest.class);
        when(request.getURI()).thenReturn(URI.create(uri));
        return request;
    }
}
