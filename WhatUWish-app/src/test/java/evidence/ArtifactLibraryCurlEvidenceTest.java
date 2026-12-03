package evidence;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import org.junit.Assume;
import org.junit.Test;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;

import java.io.IOException;
import java.net.ServerSocket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * 生成 T-35 的 curl 原始证据。
 *
 * <p>默认跳过；显式运行：
 * {@code mvn -o test -pl WhatUWish-app -DskipTests=false -Dtest=ArtifactLibraryCurlEvidenceTest -Devidence.curl=true -Dsurefire.failIfNoSpecifiedTests=false}
 * 该测试启动一个隔离的本地 HTTP 服务（内存仓储 + 本地临时内容目录），不连接共享数据库、
 * LLM 或对象存储；身份用测试头注入替代 JWT。</p>
 */
public class ArtifactLibraryCurlEvidenceTest {

    @Test
    public void captureCurlEvidence() throws Exception {
        Assume.assumeTrue("set -Devidence.curl=true to capture curl evidence",
                Boolean.getBoolean("evidence.curl"));

        int port = freePort();
        ConfigurableApplicationContext context = new SpringApplicationBuilder(
                ArtifactLibraryEvidenceServer.class)
                .properties("server.port=" + port,
                        "spring.config.name=evidence-server-none",
                        "spring.main.banner-mode=off",
                        "spring.main.web-application-type=servlet",
                        "spring.main.allow-bean-definition-overriding=true",
                        "spring.ai.openai.api-key=evidence-not-a-secret",
                        "spring.ai.openai.base-url=http://127.0.0.1:9",
                        "spring.autoconfigure.exclude="
                                + "org.springframework.boot.autoconfigure.jdbc.DataSourceAutoConfiguration,"
                                + "org.mybatis.spring.boot.autoconfigure.MybatisAutoConfiguration,"
                                + "org.springframework.ai.vectorstore.pgvector.autoconfigure.PgVectorStoreAutoConfiguration",
                        "logging.level.root=WARN")
                .run();
        try {
            Path out = evidenceDir();
            Files.createDirectories(out);

            String firstPage = run(out, "01-artifacts-list-page1.txt", "GET",
                    url(port, "/api/v1/artifacts?limit=2"), "evidence-a", null);
            String cursor = cursorOf(firstPage);
            assertNotNull("nextCursor missing from page 1", cursor);

            run(out, "02-artifacts-list-page2.txt", "GET",
                    url(port, "/api/v1/artifacts?limit=2&cursor=" + urlEncode(cursor)), "evidence-a", null);
            run(out, "03-artifacts-filter.txt", "GET",
                    url(port, "/api/v1/artifacts?type=report&sessionId=s-a&q=AI"), "evidence-a", null);
            run(out, "04-artifact-detail.txt", "GET",
                    url(port, "/api/v1/artifacts/a-report"), "evidence-a", null);
            run(out, "05-artifact-delete.txt", "DELETE",
                    url(port, "/api/v1/artifacts/a-table"), "evidence-a", null);
            run(out, "06-artifact-delete-repeat.txt", "DELETE",
                    url(port, "/api/v1/artifacts/a-table"), "evidence-a", null);
            run(out, "07-artifact-detail-after-delete.txt", "GET",
                    url(port, "/api/v1/artifacts/a-table"), "evidence-a", null);
            run(out, "08-artifact-content-after-delete.txt", "GET",
                    url(port, "/api/v1/artifacts/runs/run-a/a-table"), "evidence-a", null);
            run(out, "09-cross-user-detail.txt", "GET",
                    url(port, "/api/v1/artifacts/a-report"), "evidence-b", null);
            run(out, "10-cross-user-delete.txt", "DELETE",
                    url(port, "/api/v1/artifacts/a-report"), "evidence-b", null);
            run(out, "11-cross-user-session-filter.txt", "GET",
                    url(port, "/api/v1/artifacts?sessionId=s-b"), "evidence-a", null);
            run(out, "12-artifacts-list-after-delete.txt", "GET",
                    url(port, "/api/v1/artifacts"), "evidence-a", null);
            run(out, "13-conversation-files-list.txt", "GET",
                    url(port, "/api/v1/conversation-files?limit=1"), "evidence-a", null);
            run(out, "14-conversation-files-quota.txt", "GET",
                    url(port, "/api/v1/conversation-files/quota"), "evidence-a", null);
            run(out, "15-conversation-files-other-session.txt", "GET",
                    url(port, "/api/v1/conversation-files?sessionId=fs-b"), "evidence-a", null);
            run(out, "16-invalid-cursor.txt", "GET",
                    url(port, "/api/v1/artifacts?cursor=broken"), "evidence-a", null);
            run(out, "17-invalid-limit.txt", "GET",
                    url(port, "/api/v1/artifacts?limit=999"), "evidence-a", null);

            assertNoStorageFields(out);
            writeSummary(out, port);
        } finally {
            context.close();
        }
    }

    private String run(Path out, String file, String method, String url, String user, String body)
            throws IOException, InterruptedException {
        List<String> command = new ArrayList<>();
        command.add("curl");
        command.add("-sS");
        command.add("-i");
        command.add("-X");
        command.add(method);
        command.add("-H");
        command.add("X-Evidence-User: " + user);
        if (body != null) {
            command.add("-H");
            command.add("Content-Type: application/json");
            command.add("--data-raw");
            command.add(body);
        }
        command.add(url);

        Process process = new ProcessBuilder(command).redirectErrorStream(true).start();
        String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        int exit = process.waitFor();
        String recorded = "$ curl -sS -i -X " + method + " -H \"X-Evidence-User: " + user + "\" "
                + url + "\n# curl exit=" + exit + "\n\n" + output + "\n";
        Files.writeString(out.resolve(file), recorded, StandardCharsets.UTF_8);
        return output;
    }

    private String cursorOf(String response) {
        int split = response.indexOf("\r\n\r\n");
        String body = split >= 0 ? response.substring(split + 4) : response;
        JSONObject json = JSON.parseObject(body.trim());
        return json.getJSONObject("data").getString("nextCursor");
    }

    private String url(int port, String path) {
        return "http://127.0.0.1:" + port + path;
    }

    private String urlEncode(String value) {
        return java.net.URLEncoder.encode(value, StandardCharsets.UTF_8);
    }

    private int freePort() throws IOException {
        try (ServerSocket socket = new ServerSocket(0)) {
            return socket.getLocalPort();
        }
    }

    private Path evidenceDir() {
        Path moduleDocs = Paths.get("..", "docs", "evidence", "T-20261203-35");
        if (Files.exists(Paths.get("..", "docs"))) {
            return moduleDocs;
        }
        return Paths.get("docs", "evidence", "T-20261203-35");
    }

    private void assertNoStorageFields(Path out) throws IOException {
        try (var files = Files.list(out)) {
            for (Path file : files.filter(path -> path.toString().endsWith(".txt")).toList()) {
                String content = Files.readString(file, StandardCharsets.UTF_8);
                assertFalse(file.getFileName() + " leaked storageKey", content.contains("storageKey"));
                assertFalse(file.getFileName() + " leaked storageRef", content.contains("storageRef"));
                assertFalse(file.getFileName() + " leaked content key", content.contains("run-a/report.md"));
                assertTrue(file.getFileName() + " missing status line", content.contains("HTTP/1.1"));
            }
        }
    }

    private void writeSummary(Path out, int port) throws IOException {
        Files.writeString(out.resolve("README.md"), """
                # T-20261203-35 curl 证据

                - 日期：2026-12-03
                - 服务：`evidence.ArtifactLibraryEvidenceServer` 隔离实例，随机端口 `%d`，内存仓储 + 本地临时内容目录。
                - 身份：测试过滤器读取 `X-Evidence-User`，替代 JWT；生产 JWT 过滤器未在本证据中运行。
                - 未连接共享数据库/LLM/对象存储，未重启共享服务（8091/8092）。
                - 每个 `.txt` 含执行的 curl 命令、curl 退出码与原始响应（含状态行/响应头/响应体）。
                - `assertNoStorageFields` 已断言所有响应不含 `storageKey`、`storageRef` 与内容相对路径。
                """.formatted(port), StandardCharsets.UTF_8);
    }
}
