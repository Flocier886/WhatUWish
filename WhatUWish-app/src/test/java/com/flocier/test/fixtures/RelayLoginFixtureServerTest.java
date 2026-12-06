package com.flocier.test.fixtures;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;

import static org.junit.Assert.*;

/**
 * C 组真实浏览器测试的本地站点夹具自测。
 *
 * <p>本测试只证明夹具的 /public、/login、/private 语义；真实扩展登录态仍必须在
 * C 组用已授权扩展执行，不能用本测试冒充。</p>
 */
public class RelayLoginFixtureServerTest {

    private HttpServer server;
    private String baseUrl;

    @Before
    public void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/public", exchange -> respond(exchange, 200,
                "<title>Relay Public OK</title><h1>Relay Public OK</h1>", null));
        server.createContext("/login", exchange -> {
            exchange.getResponseHeaders().add("Location", "/private");
            respond(exchange, 302, "login required", "relay_session=ok; Path=/; HttpOnly");
        });
        server.createContext("/private", exchange -> {
            String cookie = exchange.getRequestHeaders().getFirst("Cookie");
            if (cookie != null && cookie.contains("relay_session=ok")) {
                respond(exchange, 200, "<title>Relay Private OK</title><h1>Relay Private OK</h1>", null);
            } else {
                exchange.getResponseHeaders().add("Location", "/login?next=/private");
                respond(exchange, 302, "login required", null);
            }
        });
        server.start();
        baseUrl = "http://127.0.0.1:" + server.getAddress().getPort();
    }

    @After
    public void stop() {
        if (server != null) server.stop(0);
    }

    @Test
    public void publicPageIsAnonymous() throws Exception {
        HttpResponse<String> response = get("/public", null);
        assertEquals(200, response.statusCode());
        assertTrue(response.body().contains("Relay Public OK"));
    }

    @Test
    public void privatePageRedirectsToLoginWithoutCookie() throws Exception {
        HttpResponse<String> response = get("/private", null);
        assertEquals(302, response.statusCode());
        assertEquals("/login?next=/private", response.headers().firstValue("Location").orElse(""));
        assertTrue(response.body().contains("login required"));
    }

    @Test
    public void loginSetsCookieAndPrivatePageReadsIt() throws Exception {
        HttpResponse<String> login = get("/login?next=/private", null);
        assertEquals(302, login.statusCode());
        String setCookie = login.headers().firstValue("Set-Cookie").orElse("");
        assertTrue(setCookie.contains("relay_session=ok"));
        assertTrue(setCookie.contains("HttpOnly"));
        assertEquals("/private", login.headers().firstValue("Location").orElse(""));

        HttpResponse<String> privatePage = get("/private", "relay_session=ok");
        assertEquals(200, privatePage.statusCode());
        assertTrue(privatePage.body().contains("Relay Private OK"));
    }

    private HttpResponse<String> get(String path, String cookie) throws Exception {
        HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create(baseUrl + path)).GET();
        if (cookie != null) builder.header("Cookie", cookie);
        return HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NEVER).build()
                .send(builder.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
    }

    private static void respond(HttpExchange exchange, int status, String body, String setCookie) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        if (setCookie != null) exchange.getResponseHeaders().add("Set-Cookie", setCookie);
        exchange.sendResponseHeaders(status, bytes.length);
        exchange.getResponseBody().write(bytes);
        exchange.close();
    }
}
