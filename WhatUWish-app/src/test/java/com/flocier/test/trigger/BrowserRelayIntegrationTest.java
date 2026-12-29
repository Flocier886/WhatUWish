package com.flocier.test.trigger;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import com.flocier.application.agent.browser.BrowserPairingView;
import com.flocier.application.agent.browser.BrowserRelayApplicationService;
import com.flocier.application.agent.auth.JwtTokenService;
import com.flocier.domain.user.adapter.repository.IUserAccountRepository;
import com.flocier.domain.user.adapter.repository.IUserAuthSessionRepository;
import com.flocier.domain.user.model.entity.UserAccount;
import com.flocier.domain.user.model.entity.UserAuthSession;
import com.flocier.domain.user.model.enums.UserAccountStatus;
import com.flocier.test.support.TemporarySchemaContextInitializer;
import com.flocier.test.support.TestSchemaGuard;
import com.flocier.types.auth.UserRole;
import jakarta.servlet.ServletContext;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.junit4.SpringRunner;

import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.net.http.WebSocketHandshakeException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.CompletionException;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.Assert.*;

/**
 * B 组：真实 Servlet WebSocket 容器下的 Relay 集成测试。
 *
 * <p>本测试显式保持 {@code reactor.browser-relay.enabled=true}，使用
 * {@code RANDOM_PORT}，命令中不得出现 {@code -Dreactor.browser-relay.enabled=false}。</p>
 */
@RunWith(SpringRunner.class)
@ContextConfiguration(initializers = TemporarySchemaContextInitializer.class)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "reactor.browser-relay.enabled=true",
        "reactor.browser-relay.internal-rpc-secret=test-relay-secret",
        "reactor.browser-relay.rpc-timeout-seconds=2",
        "reactor.browser-relay.pairing-ttl-seconds=300",
        "reactor.opencli.enabled=false",
        "reactor.agent-browser.enabled=false",
        "spring.rabbitmq.listener.simple.auto-startup=false"
})
public class BrowserRelayIntegrationTest {

    private static final String EXTENSION_ORIGIN = "chrome-extension://test";

    @LocalServerPort
    private int port;

    @Autowired
    private TestRestTemplate rest;

    @Autowired
    private BrowserRelayApplicationService pairing;

    @Autowired
    private JwtTokenService jwtTokenService;

    @Autowired
    private IUserAccountRepository accountRepository;

    @Autowired
    private IUserAuthSessionRepository sessionRepository;

    @Autowired
    private ServletContext servletContext;

    @Autowired
    private Environment environment;

    /** 本测试会插入账号与会话；写库前先证明目标是临时 schema。 */
    @Before
    public void requireTemporarySchema() {
        TestSchemaGuard.assertTemporarySchema(
                environment.getRequiredProperty("spring.datasource.mysql.url"));
    }

    @Test
    public void b1RelayContextStartsWithRealServerContainer() {
        assertNotNull(servletContext.getAttribute("jakarta.websocket.server.ServerContainer"));
    }

    @Test
    public void b2InvalidTokenHandshakeIsRejected() {
        try {
            connect("bad-token");
            fail("invalid token must be rejected during handshake");
        } catch (CompletionException expected) {
            assertTrue(expected.getCause() instanceof WebSocketHandshakeException
                    || String.valueOf(expected.getCause()).contains("Handshake"));
        }
    }

    @Test
    public void b3ValidTokenComesOnlineAndTabChangedUpdatesStatus() throws Exception {
        String userId = "it-user-b3";
        RelayClient client = connect(pairing(userId).getToken());
        try {
            awaitStatus(userId, true, null);
            client.send("{\"type\":\"tab.changed\",\"url\":\"https://example.com/public\",\"title\":\"Relay Public OK\"}");
            awaitStatus(userId, true, "Relay Public OK");
        } finally {
            client.close();
        }
    }

    @Test
    public void b4RpcRoundTripMatchesId() throws Exception {
        String userId = "it-user-b4";
        RelayClient client = connect(pairing(userId).getToken());
        client.autoRespond = true;
        try {
            awaitStatus(userId, true, null);
            JSONObject response = rpc("{\"id\":\"rpc-b4\",\"userId\":\"" + userId + "\",\"action\":\"tabs\"}",
                    "test-relay-secret");
            assertEquals(true, response.get("ok"));
            assertEquals("rpc-b4", response.get("id"));
        } finally {
            client.close();
        }
    }

    @Test
    public void b5DisconnectMarksOfflineAndFailsPendingRpc() throws Exception {
        String userId = "it-user-b5";
        RelayClient client = connect(pairing(userId).getToken());
        ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            awaitStatus(userId, true, null);
            Future<JSONObject> pending = executor.submit(() -> rpc(
                    "{\"id\":\"rpc-b5\",\"userId\":\"" + userId + "\",\"action\":\"tabs\"}", "test-relay-secret"));
            assertNotNull(client.awaitFrame(frame -> frame.contains("\"action\":\"tabs\""), 5_000L));
            client.close();

            JSONObject response = pending.get(5, TimeUnit.SECONDS);
            assertEquals(false, response.get("ok"));
            assertEquals("browser_offline", response.get("errorCode"));
            awaitStatus(userId, false, null);
        } finally {
            executor.shutdownNow();
            client.close();
        }
    }

    @Test
    public void b6ReconnectReplacesOldConnectionAndCleansPending() throws Exception {
        String userId = "it-user-b6";
        BrowserPairingView issued = pairing(userId);
        RelayClient first = connect(issued.getToken());
        ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            awaitStatus(userId, true, null);
            Future<JSONObject> pending = executor.submit(() -> rpc(
                    "{\"id\":\"rpc-b6\",\"userId\":\"" + userId + "\",\"action\":\"tabs\"}", "test-relay-secret"));
            assertNotNull(first.awaitFrame(frame -> frame.contains("\"action\":\"tabs\""), 5_000L));

            RelayClient second = connect(issued.getToken());
            try {
                assertTrue(first.closed.await(5, TimeUnit.SECONDS));
                JSONObject response = pending.get(5, TimeUnit.SECONDS);
                assertEquals(false, response.get("ok"));
                assertEquals("browser_offline", response.get("errorCode"));
                awaitStatus(userId, true, null);
            } finally {
                second.close();
            }
        } finally {
            executor.shutdownNow();
            first.close();
        }
    }

    @Test
    public void b7UsersAreIsolated() throws Exception {
        String userA = "it-user-b7-a";
        String userB = "it-user-b7-b";
        RelayClient a = connect(pairing(userA).getToken());
        RelayClient b = connect(pairing(userB).getToken());
        a.autoRespond = true;
        try {
            awaitStatus(userA, true, null);
            awaitStatus(userB, true, null);

            JSONObject response = rpc("{\"id\":\"rpc-b7-a\",\"userId\":\"" + userA + "\",\"action\":\"tabs\"}",
                    "test-relay-secret");
            assertEquals(true, response.get("ok"));
            assertNotNull(a.awaitFrame(frame -> frame.contains("\"id\":\"rpc-b7-a\""), 5_000L));
            assertNull(b.awaitFrame(frame -> frame.contains("\"id\":\"rpc-b7-a\""), 600));

            b.close();
            awaitStatus(userB, false, null);
            awaitStatus(userA, true, null);
            JSONObject offline = rpc("{\"id\":\"rpc-b7-b\",\"userId\":\"" + userB + "\",\"action\":\"tabs\"}",
                    "test-relay-secret");
            assertEquals(false, offline.get("ok"));
            assertEquals("browser_offline", offline.get("errorCode"));
        } finally {
            a.close();
            b.close();
        }
    }

    @Test
    public void b8TimeoutReturnsUnknownAndLateResultDoesNotResurrect() throws Exception {
        String userId = "it-user-b8";
        RelayClient client = connect(pairing(userId).getToken());
        try {
            awaitStatus(userId, true, null);
            long deadline = System.currentTimeMillis() + 400;
            JSONObject response = rpc("{\"id\":\"rpc-b8\",\"userId\":\"" + userId
                    + "\",\"action\":\"tabs\",\"deadlineAt\":" + deadline + "}", "test-relay-secret");
            assertEquals(false, response.get("ok"));
            assertEquals("command_result_unknown", response.get("errorCode"));

            client.send("{\"id\":\"rpc-b8\",\"ok\":true,\"data\":{\"late\":true}}");
            client.autoRespond = true;
            JSONObject next = rpc("{\"id\":\"rpc-b8-next\",\"userId\":\"" + userId + "\",\"action\":\"tabs\"}",
                    "test-relay-secret");
            assertEquals(true, next.get("ok"));
        } finally {
            client.close();
        }
    }

    @Test
    public void b9IllegalFramesDoNotBreakConnection() throws Exception {
        String userId = "it-user-b9";
        RelayClient client = connect(pairing(userId).getToken());
        try {
            client.send("not json");
            client.send("{\"ok\":true}");
            client.send("{\"type\":\"tab.changed\"}");
            client.send("{\"type\":\"tab.changed\",\"url\":\"https://example.com/after-bad\",\"title\":\"After Bad\"}");
            awaitStatus(userId, true, "After Bad");
        } finally {
            client.close();
        }
    }

    @Test
    public void b10InternalRpcRequiresConfiguredSecret() throws Exception {
        String userId = "it-user-b10";
        RelayClient client = connect(pairing(userId).getToken());
        client.autoRespond = true;
        try {
            awaitStatus(userId, true, null);
            assertEquals("unauthorized", rpc("{\"id\":\"rpc-b10\",\"userId\":\"" + userId
                    + "\",\"action\":\"tabs\"}", null).get("errorCode"));
            assertEquals("unauthorized", rpc("{\"id\":\"rpc-b10\",\"userId\":\"" + userId
                    + "\",\"action\":\"tabs\"}", "wrong").get("errorCode"));
            assertEquals(true, rpc("{\"id\":\"rpc-b10\",\"userId\":\"" + userId
                    + "\",\"action\":\"tabs\"}", "test-relay-secret").get("ok"));
        } finally {
            client.close();
        }
    }

    @Test
    public void b11ValidTokenWithExtensionOriginConnectsAndComesOnline() throws Exception {
        String userId = "it-user-b11";
        RelayClient client = connect(pairing(userId).getToken(), EXTENSION_ORIGIN);
        try {
            awaitStatus(userId, true, null);
            client.send("{\"type\":\"tab.changed\",\"url\":\"https://example.com/ext\",\"title\":\"Extension Origin OK\"}");
            awaitStatus(userId, true, "Extension Origin OK");
        } finally {
            client.close();
        }
    }

    @Test
    public void b12InvalidTokenWithExtensionOriginRejectedByInterceptorNotCors() {
        try {
            connect("bad-token", EXTENSION_ORIGIN);
            fail("invalid token must be rejected during handshake");
        } catch (CompletionException expected) {
            Throwable cause = expected.getCause();
            assertTrue(cause instanceof WebSocketHandshakeException
                    || String.valueOf(cause).contains("Handshake"));
            if (cause instanceof WebSocketHandshakeException handshake) {
                int status = handshake.getResponse().statusCode();
                String body = responseBody(handshake);
                assertFalse("无效 token 必须由握手拦截器拒绝，而不是 CorsFilter 的 403 Invalid CORS request"
                                + "（status=" + status + " body=" + body + "）",
                        status == 403 && body.contains("Invalid CORS request"));
                assertFalse("握手拒绝响应不得包含 CORS 过滤器文案，status=" + status + " body=" + body,
                        body.contains("Invalid CORS request"));
            }
        }
    }

    @Test
    public void b13AliasPathWithExtensionOriginIsNotCorsBlocked() {
        HttpHeaders headers = new HttpHeaders();
        headers.set(HttpHeaders.ORIGIN, EXTENSION_ORIGIN);
        ResponseEntity<String> response = rest.exchange("/api/agent/browser/relay?token=bad-token",
                HttpMethod.GET, new HttpEntity<>(headers), String.class);
        int status = response.getStatusCode().value();
        assertNotEquals("别名路径不得被 CorsFilter 以 403 拦截: status=" + status
                        + " body=" + response.getBody() + " headers=" + response.getHeaders(),
                403, status);
        assertFalse(String.valueOf(response.getBody()).contains("Invalid CORS request"));
        // 当前 Java 侧只注册配置路径的 WebSocket handler；别名无 handler，如实断言 404。
        assertEquals("别名路径无 handler 应为 404（而非 CORS 403）", 404, status);
    }

    private BrowserPairingView pairing(String userId) {
        return pairing.createPairing(userId, "ws://127.0.0.1:" + port + "/api/v1/browser/relay");
    }

    private RelayClient connect(String token) {
        return connect(token, null);
    }

    private RelayClient connect(String token, String origin) {
        return RelayClient.connect("ws://127.0.0.1:" + port + "/api/v1/browser/relay?token=" + token, origin);
    }

    private static String responseBody(WebSocketHandshakeException exception) {
        Object body = exception.getResponse().body();
        try {
            if (body instanceof InputStream input) {
                return new String(input.readAllBytes(), StandardCharsets.UTF_8);
            }
            if (body instanceof byte[] bytes) {
                return new String(bytes, StandardCharsets.UTF_8);
            }
            if (body instanceof String text) {
                return text;
            }
            return body == null ? "" : String.valueOf(body);
        } catch (IOException ioFailure) {
            return "";
        }
    }

    private JSONObject status(String userId) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(accessToken(userId));
        ResponseEntity<String> response = rest.exchange("/api/v1/browser/status", HttpMethod.GET,
                new HttpEntity<>(headers), String.class);
        assertEquals(200, response.getStatusCode().value());
        return JSON.parseObject(response.getBody()).getJSONObject("data");
    }

    /** 过滤器会核对服务端会话；HTTP 状态查询前先建立可用账号与会话。 */
    private String accessToken(String userId) {
        String sessionId = "session-" + userId;
        Instant now = Instant.now();
        if (accountRepository.findByUserId(userId).isEmpty()) {
            accountRepository.insert(UserAccount.builder()
                    .userId(userId).loginName(userId).passwordHash("unused").nickname(userId)
                    .role(UserRole.USER).status(UserAccountStatus.ENABLED).deleted(false)
                    .createdAt(now).updatedAt(now).build());
        }
        if (sessionRepository.findBySessionId(sessionId).isEmpty()) {
            sessionRepository.insert(UserAuthSession.builder()
                    .sessionId(sessionId).userId(userId).refreshTokenHash("hash-" + sessionId)
                    .expiresAt(now.plusSeconds(3600)).absoluteExpiresAt(now.plusSeconds(86400))
                    .createdAt(now).lastSeenAt(now).build());
        }
        return jwtTokenService.issueAccessToken(userId, sessionId, UserRole.USER, Instant.now());
    }

    private void awaitStatus(String userId, boolean connected, String title) throws Exception {
        long deadline = System.currentTimeMillis() + 5_000L;
        JSONObject latest = null;
        while (System.currentTimeMillis() < deadline) {
            latest = status(userId);
            if (latest.getBooleanValue("connected") == connected
                    && (title == null || title.equals(latest.getString("tabTitle")))) {
                return;
            }
            Thread.sleep(100L);
        }
        fail("status did not reach connected=" + connected + " title=" + title + " latest=" + latest);
    }

    private JSONObject rpc(String body, String secret) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        if (secret != null) headers.add("X-Adapter-Secret", secret);
        ResponseEntity<String> response = rest.exchange("/internal/browser/rpc", HttpMethod.POST,
                new HttpEntity<>(body, headers), String.class);
        assertEquals(200, response.getStatusCode().value());
        return JSON.parseObject(response.getBody());
    }

    private static final class RelayClient implements WebSocket.Listener {
        private final BlockingQueue<String> frames = new LinkedBlockingQueue<>();
        private final CountDownLatch closed = new CountDownLatch(1);
        private final AtomicReference<WebSocket> socket = new AtomicReference<>();
        private final StringBuilder partial = new StringBuilder();
        private volatile boolean autoRespond;

        private static RelayClient connect(String url, String origin) {
            RelayClient listener = new RelayClient();
            WebSocket.Builder builder = HttpClient.newHttpClient().newWebSocketBuilder();
            if (origin != null) {
                builder.header("Origin", origin);
            }
            WebSocket webSocket = builder.buildAsync(URI.create(url), listener).join();
            listener.socket.set(webSocket);
            return listener;
        }

        @Override
        public void onOpen(WebSocket webSocket) {
            socket.set(webSocket);
            webSocket.request(1);
        }

        @Override
        public java.util.concurrent.CompletionStage<?> onText(WebSocket webSocket, CharSequence data, boolean last) {
            partial.append(data);
            if (last) {
                String frame = partial.toString();
                partial.setLength(0);
                frames.add(frame);
                if (autoRespond) {
                    try {
                        JSONObject json = JSON.parseObject(frame);
                        if (json.containsKey("action") && json.getString("id") != null) {
                            String id = json.getString("id");
                            webSocket.sendText("{\"id\":\"" + id + "\",\"ok\":true,\"data\":{\"tabs\":[]}}", true).join();
                        }
                    } catch (RuntimeException ignored) {
                        // 非法帧由服务端处理；测试客户端不回包。
                    }
                }
            }
            webSocket.request(1);
            return null;
        }

        @Override
        public java.util.concurrent.CompletionStage<?> onClose(WebSocket webSocket, int statusCode, String reason) {
            closed.countDown();
            return null;
        }

        @Override
        public void onError(WebSocket webSocket, Throwable error) {
            closed.countDown();
        }

        private void send(String text) {
            socket.get().sendText(text, true).join();
        }

        private String awaitFrame(java.util.function.Predicate<String> predicate, long timeoutMillis) throws Exception {
            long deadline = System.currentTimeMillis() + timeoutMillis;
            while (System.currentTimeMillis() < deadline) {
                String frame = frames.poll(Math.max(1L, deadline - System.currentTimeMillis()), TimeUnit.MILLISECONDS);
                if (frame == null) return null;
                if (predicate.test(frame)) return frame;
            }
            return null;
        }

        private void close() {
            WebSocket current = socket.get();
            if (current != null && !current.isOutputClosed()) {
                try {
                    current.sendClose(WebSocket.NORMAL_CLOSURE, "done").join();
                } catch (RuntimeException ignored) {
                    current.abort();
                }
            }
        }
    }
}
