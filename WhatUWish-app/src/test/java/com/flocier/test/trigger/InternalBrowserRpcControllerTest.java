package com.flocier.test.trigger;

import com.flocier.application.agent.browser.BrowserRelayApplicationService;
import com.flocier.domain.agent.browser.model.BrowserCommandResult;
import com.flocier.trigger.http.browser.InternalBrowserRpcController;
import com.flocier.types.agent.config.BrowserRelayProperties;
import org.junit.Test;
import org.springframework.mock.web.MockHttpServletRequest;

import java.util.Map;

import static org.junit.Assert.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/** A13：内部 RPC 的 loopback/secret 鉴权与非法 body。 */
public class InternalBrowserRpcControllerTest {

    @Test
    public void loopbackWithoutSecretIsAllowed() {
        BrowserRelayApplicationService service = mock(BrowserRelayApplicationService.class);
        when(service.execute(any())).thenReturn(BrowserCommandResult.success("rpc-1", Map.of("ok", true)));
        InternalBrowserRpcController controller = new InternalBrowserRpcController(service, new BrowserRelayProperties());

        Map<String, Object> response = controller.rpc(
                "{\"id\":\"rpc-1\",\"userId\":\"user-a\",\"action\":\"tabs\"}", request("127.0.0.1", null));

        assertEquals(true, response.get("ok"));
        assertEquals("rpc-1", response.get("id"));
        verify(service).execute(any());
    }

    @Test
    public void legacyExampleLiteralIsNotTreatedAsLoopback() {
        BrowserRelayApplicationService service = mock(BrowserRelayApplicationService.class);
        InternalBrowserRpcController controller = new InternalBrowserRpcController(service, new BrowserRelayProperties());

        // OM-06/D022：远程地址是任意字符串也不能借历史残留字面量通过 loopback 鉴权。
        Map<String, Object> response = controller.rpc(
                "{\"id\":\"rpc-1\",\"userId\":\"user-a\",\"action\":\"tabs\"}",
                request("https://example.net/id/garnet", null));

        assertEquals(false, response.get("ok"));
        assertEquals("unauthorized", response.get("errorCode"));
        verifyNoInteractions(service);
    }

    @Test
    public void nonLoopbackWithoutSecretIsRejectedBeforeExecution() {
        BrowserRelayApplicationService service = mock(BrowserRelayApplicationService.class);
        InternalBrowserRpcController controller = new InternalBrowserRpcController(service, new BrowserRelayProperties());

        Map<String, Object> response = controller.rpc(
                "{\"id\":\"rpc-1\",\"userId\":\"user-a\",\"action\":\"tabs\"}", request("10.0.0.8", null));

        assertEquals(false, response.get("ok"));
        assertEquals("unauthorized", response.get("errorCode"));
        verifyNoInteractions(service);
    }

    @Test
    public void configuredSecretRequiresMatchingHeader() {
        BrowserRelayApplicationService service = mock(BrowserRelayApplicationService.class);
        when(service.execute(any())).thenReturn(BrowserCommandResult.success("rpc-1", Map.of("ok", true)));
        BrowserRelayProperties properties = new BrowserRelayProperties();
        properties.setInternalRpcSecret("relay-secret");
        InternalBrowserRpcController controller = new InternalBrowserRpcController(service, properties);
        String body = "{\"id\":\"rpc-1\",\"userId\":\"user-a\",\"action\":\"tabs\"}";

        assertEquals("unauthorized", controller.rpc(body, request("127.0.0.1", null)).get("errorCode"));
        assertEquals("unauthorized", controller.rpc(body, request("127.0.0.1", "wrong")).get("errorCode"));
        assertEquals(true, controller.rpc(body, request("127.0.0.1", "relay-secret")).get("ok"));
        verify(service, times(1)).execute(any());
    }

    @Test
    public void invalidBodyReturnsInvalidBodyAndDoesNotExecute() {
        BrowserRelayApplicationService service = mock(BrowserRelayApplicationService.class);
        InternalBrowserRpcController controller = new InternalBrowserRpcController(service, new BrowserRelayProperties());

        Map<String, Object> response = controller.rpc("{not json", request("127.0.0.1", null));

        assertEquals(false, response.get("ok"));
        assertEquals("invalid_body", response.get("errorCode"));
        verifyNoInteractions(service);
    }

    private static MockHttpServletRequest request(String remoteAddr, String secret) {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setRemoteAddr(remoteAddr);
        if (secret != null) request.addHeader("X-Adapter-Secret", secret);
        return request;
    }
}
