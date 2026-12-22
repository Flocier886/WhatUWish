package com.flocier.test.api;

import com.flocier.application.agent.auth.AuthApplicationService;
import com.flocier.application.agent.auth.LoginRateLimiter;
import com.flocier.application.agent.auth.RegisterRateLimitProperties;
import com.flocier.application.agent.auth.RegisterRateLimiter;
import com.flocier.trigger.http.ApiExceptionHandler;
import com.flocier.trigger.http.auth.AuthController;
import com.flocier.trigger.http.support.TraceContext;
import com.flocier.trigger.http.support.TraceIdFilter;
import com.flocier.types.artifact.exception.ArtifactContentAccessException;
import com.flocier.types.artifact.model.ArtifactAccessState;
import com.flocier.types.auth.config.AuthProperties;
import com.flocier.types.auth.exception.AuthValidationException;
import com.flocier.types.auth.exception.AuthenticationException;
import com.flocier.types.auth.exception.AuthorizationException;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import com.flocier.types.exception.BadRequestException;
import com.flocier.types.exception.ConflictException;
import com.flocier.types.file.exception.ConversationFileAccessException;
import com.flocier.types.imagegeneration.exception.WorkbenchImageGenerationException;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.mockito.Mockito;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.HttpMediaTypeNotAcceptableException;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.time.Clock;
import java.time.Instant;
import java.util.Map;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** 统一异常出口的契约测试；探针端点只存在于测试源码。 */
public class ApiExceptionHandlerTest {

    private MockMvc probes;
    private MockMvc auth;

    @Before
    public void setUp() {
        probes = MockMvcBuilders.standaloneSetup(new ProbeController())
                .setControllerAdvice(new ApiExceptionHandler())
                .addFilters(new TraceIdFilter())
                .build();

        AuthProperties properties = new AuthProperties();
        properties.getJwt().setSecret("0123456789abcdef0123456789abcdef");
        properties.afterPropertiesSet();
        AuthApplicationService authService = Mockito.mock(AuthApplicationService.class);
        Mockito.when(authService.login(Mockito.any(), Mockito.any(), Mockito.any(), Mockito.any(Instant.class)))
                .thenThrow(new AuthenticationException("LOGIN_FAILED", "登录名或密码错误"));
        auth = MockMvcBuilders.standaloneSetup(new AuthController(authService, properties,
                        new LoginRateLimiter(properties, Clock.systemUTC()),
                        new RegisterRateLimiter(new RegisterRateLimitProperties(), Clock.systemUTC())))
                .setControllerAdvice(new ApiExceptionHandler())
                .build();
    }

    @Test
    public void shouldMapLoginFailureToAuthFailedWithoutRefreshSemantics() throws Exception {
        auth.perform(post("/api/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"loginName\":\"alice\",\"password\":\"bad-password\"}"))
                .andExpect(status().isUnauthorized())
                .andExpect(header().exists(TraceContext.HEADER_NAME))
                .andExpect(jsonPath("$.code").value("LOGIN_FAILED"))
                .andExpect(jsonPath("$.error.code").value("AUTH_FAILED"))
                .andExpect(jsonPath("$.error.action").value("FIX_INPUT"))
                .andExpect(jsonPath("$.error.retryable").value(false))
                .andExpect(jsonPath("$.error.message").value("登录名或密码错误"))
                .andExpect(jsonPath("$.error.traceId").isNotEmpty());
    }

    @Test
    public void shouldMapAuthBusinessExceptions() throws Exception {
        probes.perform(get("/api/test/auth/validation"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("LOGIN_NAME_EXISTS"))
                .andExpect(jsonPath("$.error.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.error.action").value("FIX_INPUT"));

        probes.perform(get("/api/test/auth/forbidden"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("ADMIN_REQUIRED"))
                .andExpect(jsonPath("$.error.code").value("FORBIDDEN"))
                .andExpect(jsonPath("$.error.action").value("BACK"));

        probes.perform(get("/api/test/auth/denied"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("RESOURCE_NOT_FOUND"))
                .andExpect(jsonPath("$.error.code").value("NOT_FOUND"))
                .andExpect(jsonPath("$.error.message").value("资源不存在"))
                .andExpect(jsonPath("$.error.action").value("BACK"));
    }

    @Test
    public void shouldNotLeakGenericIllegalArgumentDetail() throws Exception {
        probes.perform(get("/api/test/illegal-argument"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("400"))
                .andExpect(jsonPath("$.info").value("请求参数有误，请检查后重试"))
                .andExpect(jsonPath("$.error.code").value("VALIDATION_FAILED"))
                .andExpect(content().string(org.hamcrest.Matchers.not(
                        org.hamcrest.Matchers.containsString("/tmp/secret.sql"))));
    }

    @Test
    public void shouldExposeSafeBadRequestAndConflictMessages() throws Exception {
        probes.perform(get("/api/test/bad-request"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("GENUI_TREE_MISSING"))
                .andExpect(jsonPath("$.error.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.error.message").value("缺少导出内容"));

        probes.perform(get("/api/test/conflict"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("RUN_STATE_CHANGED"))
                .andExpect(jsonPath("$.error.code").value("CONFLICT"))
                .andExpect(jsonPath("$.error.action").value("REFRESH"))
                .andExpect(jsonPath("$.error.retryable").value(false))
                .andExpect(jsonPath("$.info").value("数据状态已变化，请刷新后查看"));
    }

    @Test
    public void shouldMapOnlyTwoImageWorkbenchValidationSubcodes() throws Exception {
        probes.perform(get("/api/test/image/image_generation_request_invalid"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("image_generation_request_invalid"))
                .andExpect(jsonPath("$.error.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.error.action").value("FIX_INPUT"))
                .andExpect(content().string(org.hamcrest.Matchers.not(
                        org.hamcrest.Matchers.containsString("上游原始报文"))));

        probes.perform(get("/api/test/image/image_generation_history_invalid"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("image_generation_history_invalid"))
                .andExpect(jsonPath("$.error.code").value("VALIDATION_FAILED"));
    }

    @Test
    public void shouldHideCrossUserFileSessionAs404() throws Exception {
        probes.perform(get("/api/test/file/FILE_SESSION_FORBIDDEN"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("FILE_SESSION_FORBIDDEN"))
                .andExpect(jsonPath("$.error.code").value("NOT_FOUND"))
                .andExpect(jsonPath("$.info").value("文件会话不存在或已被删除"));
    }

    @Test
    public void shouldMapArtifactStates() throws Exception {
        probes.perform(get("/api/test/artifact/NOT_FOUND"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("NOT_FOUND"))
                .andExpect(jsonPath("$.error.code").value("NOT_FOUND"));

        probes.perform(get("/api/test/artifact/UNAVAILABLE"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("UNAVAILABLE"))
                .andExpect(jsonPath("$.error.code").value("CONFLICT"))
                .andExpect(jsonPath("$.error.action").value("REFRESH"));
    }

    @Test
    public void shouldReturnInternalWithoutLeakingDetails() throws Exception {
        probes.perform(get("/api/test/boom"))
                .andExpect(status().isInternalServerError())
                .andExpect(jsonPath("$.code").value("500"))
                .andExpect(jsonPath("$.error.code").value("INTERNAL"))
                .andExpect(jsonPath("$.error.action").value("CONTACT_SUPPORT"))
                .andExpect(jsonPath("$.info").value("服务出现异常，请联系支持"))
                .andExpect(content().string(org.hamcrest.Matchers.not(
                        org.hamcrest.Matchers.containsString("/tmp/secret.sql"))));
    }

    @Test
    public void shouldNotWriteBodyWhenResponseAlreadyCommitted() {
        MockHttpServletResponse response = new MockHttpServletResponse();
        response.setCommitted(true);

        ResponseEntity<?> entity = new ApiExceptionHandler()
                .handleUnexpected(new IllegalStateException("stream failed"), response);

        Assert.assertNull(entity);
        Assert.assertEquals(0, response.getContentAsByteArray().length);
    }

    @Test
    public void shouldNotWriteErrorBodyForAnyHandlerAfterResponseCommitted() {
        ApiExceptionHandler handler = new ApiExceptionHandler();
        MockHttpServletResponse response = new MockHttpServletResponse();
        response.setCommitted(true);

        Assert.assertNull(handler.handleErrorResponse(
                new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "stream failed"), response));
        Assert.assertNull(handler.handleMediaTypeNotAcceptable(
                new HttpMediaTypeNotAcceptableException("stream failed"), response));
        Assert.assertNull(handler.handleConflict(
                new ConflictException("RUN_STATE_CHANGED", "已在 SSE 建立后变化"), response));

        Assert.assertEquals(0, response.getContentAsByteArray().length);
        Assert.assertEquals(200, response.getStatus());
    }

    @Test
    public void shouldNormalizeResponseStatusExceptionWithoutLeakingReason() throws Exception {
        MvcResult result = probes.perform(get("/api/test/status/503"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(header().exists(TraceContext.HEADER_NAME))
                .andExpect(jsonPath("$.code").value("503"))
                .andExpect(jsonPath("$.info").value("服务暂时不可用，请重试"))
                .andExpect(jsonPath("$.error.code").value("UPSTREAM_UNAVAILABLE"))
                .andExpect(jsonPath("$.error.retryable").value(true))
                .andExpect(jsonPath("$.error.action").value("RETRY"))
                .andExpect(jsonPath("$.error.message").value("服务暂时不可用，请重试"))
                .andExpect(jsonPath("$.error.traceId").isNotEmpty())
                .andExpect(content().string(org.hamcrest.Matchers.not(
                        org.hamcrest.Matchers.containsString("/tmp/secret.sql"))))
                .andReturn();
        assertTraceHeaderMatchesBody(result);

        probes.perform(get("/api/test/status/404"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("404"))
                .andExpect(jsonPath("$.error.code").value("NOT_FOUND"))
                .andExpect(jsonPath("$.error.retryable").value(false))
                .andExpect(jsonPath("$.error.action").value("BACK"))
                .andExpect(jsonPath("$.error.message").value("内容不存在或已被删除"))
                .andExpect(content().string(org.hamcrest.Matchers.not(
                        org.hamcrest.Matchers.containsString("/tmp/secret.sql"))));
    }

    @Test
    public void shouldMapNotAcceptableToUnifiedJsonEnvelope() throws Exception {
        MvcResult explicitResult = probes.perform(get("/api/test/not-acceptable"))
                .andExpect(status().isNotAcceptable())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(header().exists(TraceContext.HEADER_NAME))
                .andExpect(jsonPath("$.code").value("406"))
                .andExpect(jsonPath("$.info").value("无法提供请求的响应格式，请调整 Accept 后重试"))
                .andExpect(jsonPath("$.error.code").value("UNSUPPORTED_MEDIA_TYPE"))
                .andExpect(jsonPath("$.error.retryable").value(false))
                .andExpect(jsonPath("$.error.action").value("FIX_INPUT"))
                .andExpect(jsonPath("$.error.message").value("无法提供请求的响应格式，请调整 Accept 后重试"))
                .andExpect(jsonPath("$.error.traceId").isNotEmpty())
                .andExpect(content().string(org.hamcrest.Matchers.not(
                        org.hamcrest.Matchers.containsString("/tmp/secret.sql"))))
                .andReturn();
        assertTraceHeaderMatchesBody(explicitResult);

        probes.perform(get("/api/test/status/406"))
                .andExpect(status().isNotAcceptable())
                .andExpect(jsonPath("$.code").value("406"))
                .andExpect(jsonPath("$.error.code").value("UNSUPPORTED_MEDIA_TYPE"))
                .andExpect(jsonPath("$.error.message").value("无法提供请求的响应格式，请调整 Accept 后重试"))
                .andExpect(content().string(org.hamcrest.Matchers.not(
                        org.hamcrest.Matchers.containsString("/tmp/secret.sql"))));

        // 框架在内容协商阶段抛出的 406 也必须返回 JSON 统一错误体，而不是 500 或 HTML。
        probes.perform(get("/api/test/json-only").accept(MediaType.APPLICATION_XML))
                .andExpect(status().isNotAcceptable())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(header().exists(TraceContext.HEADER_NAME))
                .andExpect(jsonPath("$.code").value("406"))
                .andExpect(jsonPath("$.error.code").value("UNSUPPORTED_MEDIA_TYPE"))
                .andExpect(jsonPath("$.error.retryable").value(false))
                .andExpect(jsonPath("$.error.traceId").isNotEmpty());
    }

    @Test
    public void shouldReuseRequestTraceIdAcrossHeaderBodyAndLog() throws Exception {
        MvcResult result = probes.perform(get("/api/test/boom")
                        .header(TraceContext.REQUEST_ID_HEADER, "trace-contract-1"))
                .andExpect(status().isInternalServerError())
                .andExpect(header().string(TraceContext.HEADER_NAME, "trace-contract-1"))
                .andExpect(jsonPath("$.error.code").value("INTERNAL"))
                .andExpect(jsonPath("$.error.traceId").value("trace-contract-1"))
                .andReturn();
        assertTraceHeaderMatchesBody(result);
    }

    private static void assertTraceHeaderMatchesBody(MvcResult result) throws Exception {
        String headerTraceId = result.getResponse().getHeader(TraceContext.HEADER_NAME);
        Assert.assertNotNull(headerTraceId);
        Object bodyTraceId = com.jayway.jsonpath.JsonPath.read(
                result.getResponse().getContentAsString(), "$.error.traceId");
        Assert.assertEquals(headerTraceId, bodyTraceId);
    }

    @RestController
    static class ProbeController {

        @GetMapping("/api/test/auth/validation")
        public void authValidation() {
            throw new AuthValidationException("LOGIN_NAME_EXISTS", "登录名已被占用");
        }

        @GetMapping("/api/test/auth/forbidden")
        public void forbidden() {
            throw new AuthorizationException("ADMIN_REQUIRED", "需要管理员权限");
        }

        @GetMapping("/api/test/auth/denied")
        public void denied() {
            throw new ResourceAccessDeniedException("RESOURCE_NOT_FOUND", "资源不存在");
        }

        @GetMapping("/api/test/illegal-argument")
        public void illegalArgument() {
            throw new IllegalArgumentException("failed reading /tmp/secret.sql");
        }

        @GetMapping("/api/test/bad-request")
        public void badRequest() {
            throw new BadRequestException("GENUI_TREE_MISSING", "缺少导出内容");
        }

        @GetMapping("/api/test/conflict")
        public void conflict() {
            throw new ConflictException("RUN_STATE_CHANGED", "  ");
        }

        @GetMapping("/api/test/image/{code}")
        public void image(@PathVariable("code") String code) {
            throw new WorkbenchImageGenerationException(code, "上游原始报文");
        }

        @GetMapping("/api/test/file/{code}")
        public void file(@PathVariable("code") String code) {
            throw new ConversationFileAccessException(code);
        }

        @GetMapping("/api/test/artifact/{state}")
        public void artifact(@PathVariable("state") String state) {
            throw new ArtifactContentAccessException(ArtifactAccessState.valueOf(state));
        }

        @GetMapping("/api/test/boom")
        public void boom() {
            throw new IllegalStateException("db failed at /tmp/secret.sql");
        }

        @GetMapping("/api/test/status/503")
        public void status503() {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "upstream /tmp/secret.sql");
        }

        @GetMapping("/api/test/status/404")
        public void status404() {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "internal /tmp/secret.sql");
        }

        @GetMapping("/api/test/status/406")
        public void status406() {
            throw new ResponseStatusException(HttpStatus.NOT_ACCEPTABLE, "internal /tmp/secret.sql");
        }

        @GetMapping("/api/test/not-acceptable")
        public void notAcceptable() throws HttpMediaTypeNotAcceptableException {
            throw new HttpMediaTypeNotAcceptableException("internal /tmp/secret.sql");
        }

        @GetMapping(value = "/api/test/json-only", produces = MediaType.APPLICATION_JSON_VALUE)
        public Map<String, String> jsonOnly() {
            return Map.of("ok", "yes");
        }
    }
}
