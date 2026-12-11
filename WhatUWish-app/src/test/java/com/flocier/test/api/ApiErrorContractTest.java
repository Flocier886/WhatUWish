package com.flocier.test.api;

import com.flocier.api.response.Response;
import com.flocier.application.agent.auth.JwtTokenService;
import com.flocier.domain.user.adapter.repository.IUserAccountRepository;
import com.flocier.domain.user.adapter.repository.IUserAuthSessionRepository;
import com.flocier.domain.user.model.entity.UserAccount;
import com.flocier.domain.user.model.entity.UserAuthSession;
import com.flocier.domain.user.model.enums.UserAccountStatus;
import com.flocier.test.support.TemporarySchemaContextInitializer;
import com.flocier.test.support.TestSchemaGuard;
import com.flocier.trigger.http.ApiErrorController;
import com.flocier.trigger.http.support.TraceContext;
import com.flocier.types.auth.UserRole;
import com.flocier.types.exception.ConcurrentRunException;
import com.jayway.jsonpath.JsonPath;
import jakarta.servlet.RequestDispatcher;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.context.annotation.Bean;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.junit4.SpringRunner;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import java.time.Instant;

/** 随机端口下的真实 HTTP 错误 envelope、未知路径与 traceId 契约；探针只在测试源码。 */
@RunWith(SpringRunner.class)
@ContextConfiguration(initializers = TemporarySchemaContextInitializer.class)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
public class ApiErrorContractTest {

    @Autowired
    private TestRestTemplate rest;

    @Autowired
    private JwtTokenService jwtTokenService;

    @Autowired
    private IUserAccountRepository accountRepository;

    @Autowired
    private IUserAuthSessionRepository sessionRepository;

    @Autowired
    private Environment environment;

    private String bearer;

    @Before
    public void setUp() {
        // 写库前先证明目标是临时 schema；共享 dev schema 只读。
        TestSchemaGuard.assertTemporarySchema(environment.getProperty("spring.datasource.mysql.url"));
        // 过滤器现在会核对服务端会话与账号状态，集成测试必须先建立可用的账号/会话。
        seedActiveSession("user-a", "session-1");
        bearer = "Bearer " + jwtTokenService.issueAccessToken("user-a", "session-1", UserRole.USER, Instant.now());
    }

    private void seedActiveSession(String userId, String sessionId) {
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
    }

    @Test
    public void shouldReturnJsonNotFoundForUnknownPathWithValidBearer() {
        ResponseEntity<String> response = exchange("/api/v1/this-path-does-not-exist", "fixed-trace-001");

        Assert.assertEquals(404, response.getStatusCode().value());
        Assert.assertTrue(MediaType.APPLICATION_JSON.isCompatibleWith(response.getHeaders().getContentType()));
        Assert.assertTrue(response.getBody().startsWith("{"));
        Assert.assertEquals("fixed-trace-001", response.getHeaders().getFirst(TraceContext.HEADER_NAME));
        Assert.assertEquals("NOT_FOUND", JsonPath.read(response.getBody(), "$.error.code"));
        Assert.assertEquals("fixed-trace-001", JsonPath.read(response.getBody(), "$.error.traceId"));
        Assert.assertEquals("BACK", JsonPath.read(response.getBody(), "$.error.action"));
    }

    @Test
    public void shouldRejectUnknownPathWithoutTokenBeforeRouting() {
        ResponseEntity<String> response = rest.getForEntity("/api/v1/this-path-does-not-exist", String.class);

        Assert.assertEquals(401, response.getStatusCode().value());
        Assert.assertTrue(MediaType.APPLICATION_JSON.isCompatibleWith(response.getHeaders().getContentType()));
        Assert.assertEquals("AUTH_REQUIRED", JsonPath.read(response.getBody(), "$.error.code"));
        Assert.assertEquals("UNAUTHENTICATED", JsonPath.read(response.getBody(), "$.code"));
    }

    @Test
    public void shouldNotLeakDetailsForInternalError() {
        ResponseEntity<String> response = exchange("/api/test/boom", "fixed-trace-500");

        Assert.assertEquals(500, response.getStatusCode().value());
        Assert.assertTrue(MediaType.APPLICATION_JSON.isCompatibleWith(response.getHeaders().getContentType()));
        Assert.assertEquals("fixed-trace-500", response.getHeaders().getFirst(TraceContext.HEADER_NAME));
        Assert.assertEquals("INTERNAL", JsonPath.read(response.getBody(), "$.error.code"));
        Assert.assertEquals("fixed-trace-500", JsonPath.read(response.getBody(), "$.error.traceId"));
        Assert.assertEquals("CONTACT_SUPPORT", JsonPath.read(response.getBody(), "$.error.action"));
        Assert.assertFalse(response.getBody().contains("/tmp/secret.sql"));
    }

    @Test
    public void shouldNotEmitErrorFieldOnSuccess() {
        ResponseEntity<String> response = exchange("/api/test/ok", null);

        Assert.assertEquals(200, response.getStatusCode().value());
        Assert.assertEquals("0000", JsonPath.read(response.getBody(), "$.code"));
        Assert.assertFalse(response.getBody().contains("\"error\""));
        Assert.assertNotNull(response.getHeaders().getFirst(TraceContext.HEADER_NAME));
    }

    @Test
    public void shouldExposeActiveRunIdentityOnConcurrentConflict() {
        ResponseEntity<String> response = exchange("/api/test/concurrent-run", null);

        Assert.assertEquals(409, response.getStatusCode().value());
        Assert.assertTrue(MediaType.APPLICATION_JSON.isCompatibleWith(response.getHeaders().getContentType()));
        Assert.assertEquals("RUN_IN_PROGRESS", JsonPath.read(response.getBody(), "$.code"));
        Assert.assertEquals("CONFLICT", JsonPath.read(response.getBody(), "$.error.code"));
        Assert.assertEquals("run-active", JsonPath.read(response.getBody(), "$.error.details.activeRunId"));
        Assert.assertEquals("session-1", JsonPath.read(response.getBody(), "$.error.details.activeSessionId"));
        Assert.assertEquals("当前会话已有运行中的任务，请等待完成或先停止",
                JsonPath.read(response.getBody(), "$.error.message"));
    }

    @Test
    public void shouldNormalizeContainerErrorDispatch() {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/v1/unknown");
        request.setAttribute(RequestDispatcher.ERROR_STATUS_CODE, 404);
        request.setAttribute(RequestDispatcher.ERROR_EXCEPTION, new IllegalStateException("boom"));

        ResponseEntity<Response<Void>> entity = new ApiErrorController().error(request);

        Assert.assertEquals(404, entity.getStatusCode().value());
        Assert.assertNotNull(entity.getBody());
        Assert.assertNotNull(entity.getBody().getError());
        Assert.assertEquals("NOT_FOUND", entity.getBody().getError().getCode());
        Assert.assertEquals("404", entity.getBody().getCode());
        Assert.assertEquals("请求的接口不存在", entity.getBody().getInfo());
        Assert.assertEquals(entity.getHeaders().getFirst(TraceContext.HEADER_NAME),
                entity.getBody().getError().getTraceId());
    }

    private ResponseEntity<String> exchange(String path, String requestId) {
        HttpHeaders headers = new HttpHeaders();
        headers.set(HttpHeaders.AUTHORIZATION, bearer);
        if (requestId != null) {
            headers.set(TraceContext.REQUEST_ID_HEADER, requestId);
        }
        return rest.exchange(path, HttpMethod.GET, new HttpEntity<>(headers), String.class);
    }

    @TestConfiguration
    static class ProbeConfig {
        @Bean
        ProbeController probeController() {
            return new ProbeController();
        }
    }

    @RestController
    static class ProbeController {
        @GetMapping("/api/test/ok")
        public Response<String> ok() {
            return Response.<String>builder().code("0000").info("成功").data("ok").build();
        }

        @GetMapping("/api/test/boom")
        public Response<String> boom() {
            throw new IllegalStateException("db failed at /tmp/secret.sql");
        }

        @GetMapping("/api/test/concurrent-run")
        public Response<String> concurrentRun() {
            throw new ConcurrentRunException("RUN_IN_PROGRESS", "当前会话已有运行中的任务，请等待完成或先停止",
                    "run-active", "session-1");
        }
    }
}
