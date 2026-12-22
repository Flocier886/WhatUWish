package com.flocier.trigger.http;

import com.flocier.api.response.Response;
import com.flocier.application.agent.auth.RegisterRateLimitedException;
import com.flocier.application.agent.runtimeevent.supersede.SupersedeConflictException;
import com.flocier.application.agent.runtimeevent.supersede.SupersedeValidationException;
import com.flocier.trigger.http.support.ApiErrorResponses;
import com.flocier.trigger.http.support.FileErrorMessages;
import com.flocier.trigger.http.support.ImageWorkbenchErrorMapper;
import com.flocier.trigger.http.support.TraceContext;
import com.flocier.types.artifact.exception.ArtifactContentAccessException;
import com.flocier.types.artifact.model.ArtifactAccessState;
import com.flocier.types.auth.exception.AuthValidationException;
import com.flocier.types.auth.exception.AuthenticationException;
import com.flocier.types.auth.exception.AuthorizationException;
import com.flocier.types.auth.exception.LoginRateLimitedException;
import com.flocier.types.auth.exception.PasswordPolicyException;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import com.flocier.types.exception.ApiErrorCode;
import com.flocier.types.exception.BadRequestException;
import com.flocier.types.exception.ConcurrentRunException;
import com.flocier.types.exception.ConflictException;
import com.flocier.types.file.exception.ConversationFileAccessException;
import com.flocier.types.imagegeneration.exception.WorkbenchImageGenerationException;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.ConstraintViolationException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.validation.BindException;
import org.springframework.web.ErrorResponseException;
import org.springframework.web.HttpMediaTypeNotAcceptableException;
import org.springframework.web.HttpMediaTypeNotSupportedException;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.HandlerMethodValidationException;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import org.springframework.web.multipart.MultipartException;
import org.springframework.web.multipart.support.MissingServletRequestPartException;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.NoHandlerFoundException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

/**
 * 唯一 HTTP 异常出口：业务异常 → 参数/路径/方法/媒体类型 → 状态异常归一 → 兜底。
 * 只输出 curated 安全文案；原始异常信息仅进日志，5xx 不回显 reason。
 *
 * <p>SSE 等已提交响应不能再写 JSON 错误体：所有分支在写出前检查
 * {@link HttpServletResponse#isCommitted()}，已提交时记录日志并放弃写入，
 * 运行期失败由终态 Runtime Event（如 {@code RUN_FAILED}/{@code RUN_CANCELLED}）表达。</p>
 */
@RestControllerAdvice
public class ApiExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(ApiExceptionHandler.class);
    private static final String BAD_INPUT_MESSAGE = "请求参数有误，请检查后重试";
    private static final String NOT_FOUND_MESSAGE = "请求的接口不存在";
    /** 406 与 415 语义不同，但 WhatUWish-types 不在本卡允许路径，复用同一媒体类型错误家族码。 */
    static final String NOT_ACCEPTABLE_MESSAGE = "无法提供请求的响应格式，请调整 Accept 后重试";

    private static final Set<String> EXPIRED_AUTH_CODES = Set.of(
            "TOKEN_EXPIRED",
            "SESSION_EXPIRED",
            "SESSION_REVOKED",
            "REFRESH_TOKEN_MISSING",
            "REFRESH_TOKEN_INVALID",
            "REFRESH_TOKEN_REUSED"
    );

    /** 已提交（典型为 SSE 已写出首帧）后不再写任何错误体或响应头。 */
    private static boolean skipIfCommitted(HttpServletResponse response, String context) {
        if (response == null || !response.isCommitted()) {
            return false;
        }
        log.warn("响应已提交，跳过错误体写入 context={}, traceId={}", context, TraceContext.currentOrNew());
        return true;
    }

    // ---------------- 认证 / 授权 ----------------

    @ExceptionHandler(AuthenticationException.class)
    public ResponseEntity<Response<Void>> handleAuthentication(AuthenticationException exception,
                                                               HttpServletResponse response) {
        if (skipIfCommitted(response, "authentication")) return null;
        ApiErrorCode errorCode = authErrorCode(exception.getCode());
        return ApiErrorResponses.entity(errorCode, exception.getCode(), curated(exception.getMessage(), exception.getCode(), errorCode));
    }

    /** 注册请求限流：与登录限流同一 429 契约，按独立业务码输出，不泄露账号存在性。 */
    @ExceptionHandler(RegisterRateLimitedException.class)
    public ResponseEntity<Response<Void>> handleRegisterRateLimited(RegisterRateLimitedException exception,
                                                                    HttpServletResponse response) {
        if (skipIfCommitted(response, "registerRateLimited")) return null;
        return rateLimited(exception.getCode(), exception.getMessage(), exception.getRetryAfterSeconds());
    }

    /**
     * 登录失败限流：429 + 稳定业务码 + Retry-After 秒数。文案与普通登录失败保持同样克制，
     * 不携带账号是否存在等信息。
     */
    @ExceptionHandler(LoginRateLimitedException.class)
    public ResponseEntity<Response<Void>> handleLoginRateLimited(LoginRateLimitedException exception,
                                                                 HttpServletResponse response) {
        if (skipIfCommitted(response, "loginRateLimited")) return null;
        return rateLimited(exception.getCode(), exception.getMessage(), exception.getRetryAfterSeconds());
    }

    private ResponseEntity<Response<Void>> rateLimited(String code, String message, long retryAfterSeconds) {
        ApiErrorCode errorCode = ApiErrorCode.RATE_LIMITED;
        String traceId = TraceContext.currentOrNew();
        Response<Void> body = ApiErrorResponses.body(errorCode, code, message,
                errorCode.getHttpStatus(), traceId);
        return ResponseEntity.status(errorCode.getHttpStatus())
                .contentType(MediaType.APPLICATION_JSON)
                .header(TraceContext.HEADER_NAME, traceId)
                .header(HttpHeaders.RETRY_AFTER, Long.toString(Math.max(1L, retryAfterSeconds)))
                .body(body);
    }

    @ExceptionHandler(AuthorizationException.class)
    public ResponseEntity<Response<Void>> handleAuthorization(AuthorizationException exception,
                                                              HttpServletResponse response) {
        if (skipIfCommitted(response, "authorization")) return null;
        return ApiErrorResponses.entity(ApiErrorCode.FORBIDDEN, exception.getCode(),
                curated(exception.getMessage(), exception.getCode(), ApiErrorCode.FORBIDDEN));
    }

    @ExceptionHandler(ResourceAccessDeniedException.class)
    public ResponseEntity<Response<Void>> handleResourceDenied(ResourceAccessDeniedException exception,
                                                               HttpServletResponse response) {
        if (skipIfCommitted(response, "resourceDenied")) return null;
        return ApiErrorResponses.entity(ApiErrorCode.NOT_FOUND, exception.getCode(),
                curated(exception.getMessage(), exception.getCode(), ApiErrorCode.NOT_FOUND));
    }

    @ExceptionHandler({AuthValidationException.class, PasswordPolicyException.class})
    public ResponseEntity<Response<Void>> handleAuthValidation(RuntimeException exception,
                                                               HttpServletResponse response) {
        if (skipIfCommitted(response, "authValidation")) return null;
        String code = exception instanceof AuthValidationException validation ? validation.getCode()
                : ((PasswordPolicyException) exception).getCode();
        return ApiErrorResponses.entity(ApiErrorCode.VALIDATION_FAILED, code,
                curated(exception.getMessage(), code, ApiErrorCode.VALIDATION_FAILED));
    }

    // ---------------- 显式业务异常 ----------------

    @ExceptionHandler(BadRequestException.class)
    public ResponseEntity<Response<Void>> handleBadRequest(BadRequestException exception,
                                                           HttpServletResponse response) {
        if (skipIfCommitted(response, "badRequest")) return null;
        return ApiErrorResponses.entity(ApiErrorCode.VALIDATION_FAILED, exception.getCode(),
                exception.getSafeMessage());
    }

    @ExceptionHandler(ConflictException.class)
    public ResponseEntity<Response<Void>> handleConflict(ConflictException exception,
                                                         HttpServletResponse response) {
        if (skipIfCommitted(response, "conflict")) return null;
        return ApiErrorResponses.entity(ApiErrorCode.CONFLICT, exception.getCode(), exception.getSafeMessage(),
                concurrentRunDetails(exception));
    }

    /** 替代/回退的语义校验失败固定 422；通用 400 不吞掉更具体的业务码。 */
    @ExceptionHandler(SupersedeValidationException.class)
    public ResponseEntity<Response<Void>> handleSupersedeValidation(SupersedeValidationException exception,
                                                                    HttpServletResponse response) {
        if (skipIfCommitted(response, "supersedeValidation")) return null;
        return ApiErrorResponses.entity(ApiErrorCode.VALIDATION_FAILED, exception.getCode(),
                exception.getSafeMessage(), 422);
    }

    /** RUN_ALREADY_SUPERSEDED 额外暴露替代它的新 Run；SUPERSEDE_NOT_TAIL 暴露当前尾部。 */
    @ExceptionHandler(SupersedeConflictException.class)
    public ResponseEntity<Response<Void>> handleSupersedeConflict(SupersedeConflictException exception,
                                                                  HttpServletResponse response) {
        if (skipIfCommitted(response, "supersedeConflict")) return null;
        LinkedHashMap<String, Object> details = new LinkedHashMap<>();
        if (exception.getSupersededByRunId() != null) {
            details.put("supersededByRunId", exception.getSupersededByRunId());
        }
        if (exception.getTailRunId() != null) {
            details.put("tailRunId", exception.getTailRunId());
        }
        return ApiErrorResponses.entity(ApiErrorCode.CONFLICT, exception.getCode(), exception.getSafeMessage(),
                details.isEmpty() ? null : details);
    }

    /** 并发 Run 冲突额外暴露已有 Run 身份；其余 409 保持原 envelope。 */
    static Map<String, Object> concurrentRunDetails(ConflictException exception) {
        if (!(exception instanceof ConcurrentRunException concurrent)) {
            return null;
        }
        LinkedHashMap<String, Object> details = new LinkedHashMap<>();
        if (concurrent.getActiveRunId() != null) details.put("activeRunId", concurrent.getActiveRunId());
        if (concurrent.getActiveSessionId() != null) details.put("activeSessionId", concurrent.getActiveSessionId());
        return details.isEmpty() ? null : details;
    }

    /** 泛型 IAE 只说明请求参数有误；原文可能含路径/SQL/内部标识，仅进 WARN 日志。 */
    @ExceptionHandler(IllegalArgumentException.class)
    public ResponseEntity<Response<Void>> handleIllegalArgument(IllegalArgumentException exception,
                                                                HttpServletResponse response) {
        if (skipIfCommitted(response, "illegalArgument")) return null;
        String traceId = TraceContext.currentOrNew();
        log.warn("非法请求参数 traceId={}, detail={}", traceId, exception.getMessage());
        return ApiErrorResponses.entity(ApiErrorCode.VALIDATION_FAILED, "400", BAD_INPUT_MESSAGE, 400, null, traceId);
    }

    // ---------------- 文件 / 产物 / 图片工作台 ----------------

    @ExceptionHandler(ConversationFileAccessException.class)
    public ResponseEntity<Response<Void>> handleConversationFile(ConversationFileAccessException exception,
                                                                 HttpServletResponse response) {
        if (skipIfCommitted(response, "conversationFile")) return null;
        String code = exception.getCode();
        return ApiErrorResponses.entity(fileErrorCode(code), code, FileErrorMessages.message(code));
    }

    @ExceptionHandler(ArtifactContentAccessException.class)
    public ResponseEntity<Response<Void>> handleArtifactContent(ArtifactContentAccessException exception,
                                                                HttpServletResponse response) {
        if (skipIfCommitted(response, "artifactContent")) return null;
        ArtifactAccessState state = exception.getState();
        String code = exception.getCode() == null ? state.name() : exception.getCode();
        if (state == ArtifactAccessState.UNAVAILABLE) {
            return ApiErrorResponses.entity(ApiErrorCode.CONFLICT, code, "内容暂时不可用，请刷新后查看");
        }
        return ApiErrorResponses.entity(ApiErrorCode.NOT_FOUND, code, "内容不存在或已被删除");
    }

    /**
     * 图片工作台只有 request/history 两类子码可到达 HTTP 400；
     * 执行期失败由 domain 收敛为 200 in-band，不在此伪造 5xx。
     */
    @ExceptionHandler(WorkbenchImageGenerationException.class)
    public ResponseEntity<Response<Void>> handleImageWorkbench(WorkbenchImageGenerationException exception,
                                                               HttpServletResponse response) {
        if (skipIfCommitted(response, "imageWorkbench")) return null;
        String code = exception.getErrorCode();
        String traceId = TraceContext.currentOrNew();
        ImageWorkbenchErrorMapper.Mapping mapping = ImageWorkbenchErrorMapper.httpBadRequest(code)
                .orElseGet(() -> {
                    log.warn("未归类的图片工作台异常 traceId={}, errorCode={}", traceId, code);
                    return new ImageWorkbenchErrorMapper.Mapping(ApiErrorCode.VALIDATION_FAILED, BAD_INPUT_MESSAGE);
                });
        return ApiErrorResponses.entity(mapping.errorCode(), code, mapping.message(),
                mapping.errorCode().getHttpStatus(), null, traceId);
    }

    // ---------------- 框架参数 / 路径 / 方法 / 媒体类型 ----------------

    @ExceptionHandler({
            MissingServletRequestPartException.class,
            MissingServletRequestParameterException.class,
            HttpMessageNotReadableException.class,
            MethodArgumentTypeMismatchException.class,
            MethodArgumentNotValidException.class,
            BindException.class,
            HandlerMethodValidationException.class,
            ConstraintViolationException.class
    })
    public ResponseEntity<Response<Void>> handleInvalidRequest(Exception exception,
                                                               HttpServletResponse response) {
        if (skipIfCommitted(response, "invalidRequest")) return null;
        return ApiErrorResponses.entity(ApiErrorCode.VALIDATION_FAILED, "400", BAD_INPUT_MESSAGE);
    }

    @ExceptionHandler(MaxUploadSizeExceededException.class)
    public ResponseEntity<Response<Void>> handleMaxUploadSize(MaxUploadSizeExceededException exception,
                                                              HttpServletResponse response) {
        if (skipIfCommitted(response, "maxUploadSize")) return null;
        return ApiErrorResponses.entity(ApiErrorCode.FILE_TOO_LARGE, "413", null);
    }

    @ExceptionHandler(MultipartException.class)
    public ResponseEntity<Response<Void>> handleMultipart(MultipartException exception,
                                                          HttpServletResponse response) {
        if (skipIfCommitted(response, "multipart")) return null;
        if (exception.getCause() instanceof MaxUploadSizeExceededException) {
            return ApiErrorResponses.entity(ApiErrorCode.FILE_TOO_LARGE, "413", null);
        }
        return ApiErrorResponses.entity(ApiErrorCode.VALIDATION_FAILED, "400", BAD_INPUT_MESSAGE);
    }

    @ExceptionHandler(HttpRequestMethodNotSupportedException.class)
    public ResponseEntity<Response<Void>> handleMethodNotSupported(HttpRequestMethodNotSupportedException exception,
                                                                   HttpServletResponse response) {
        if (skipIfCommitted(response, "methodNotSupported")) return null;
        return ApiErrorResponses.entity(ApiErrorCode.METHOD_NOT_ALLOWED, "405", null);
    }

    @ExceptionHandler(HttpMediaTypeNotSupportedException.class)
    public ResponseEntity<Response<Void>> handleMediaTypeNotSupported(HttpMediaTypeNotSupportedException exception,
                                                                      HttpServletResponse response) {
        if (skipIfCommitted(response, "mediaTypeNotSupported")) return null;
        return ApiErrorResponses.entity(ApiErrorCode.UNSUPPORTED_MEDIA_TYPE, "415", null);
    }

    /**
     * 406：Accept 协商失败时仍返回统一 JSON 错误体，并显式设置 Content-Type 避免二次协商失败。
     * 原始 supported media types/异常消息只进日志背景，不回显到 body。
     */
    @ExceptionHandler(HttpMediaTypeNotAcceptableException.class)
    public ResponseEntity<Response<Void>> handleMediaTypeNotAcceptable(HttpMediaTypeNotAcceptableException exception,
                                                                       HttpServletResponse response) {
        if (skipIfCommitted(response, "mediaTypeNotAcceptable")) return null;
        String traceId = TraceContext.currentOrNew();
        return ApiErrorResponses.entity(ApiErrorCode.UNSUPPORTED_MEDIA_TYPE, "406",
                NOT_ACCEPTABLE_MESSAGE, 406, null, traceId);
    }

    @ExceptionHandler({NoResourceFoundException.class, NoHandlerFoundException.class})
    public ResponseEntity<Response<Void>> handleNoHandler(Exception exception, HttpServletResponse response) {
        if (skipIfCommitted(response, "noHandler")) return null;
        return ApiErrorResponses.entity(ApiErrorCode.NOT_FOUND, "404", NOT_FOUND_MESSAGE);
    }

    /** ResponseStatusException 显式走同一状态归一（Spring 6 中亦继承 ErrorResponseException）。 */
    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Response<Void>> handleResponseStatus(ResponseStatusException exception,
                                                               HttpServletResponse response) {
        return handleErrorResponse(exception, response);
    }

    /**
     * 携带状态码的框架异常（含 {@code ResponseStatusException}）按原状态归一；
     * 4xx 用该状态默认文案（406 使用协商失败文案），5xx 一律固定文案，不回显 reason。
     */
    @ExceptionHandler(ErrorResponseException.class)
    public ResponseEntity<Response<Void>> handleErrorResponse(ErrorResponseException exception,
                                                              HttpServletResponse response) {
        int status = exception.getStatusCode().value();
        if (skipIfCommitted(response, "errorResponse")) return null;
        ApiErrorCode errorCode = errorCodeForStatus(status);
        String message = status >= 500 ? null
                : (status == 406 ? NOT_ACCEPTABLE_MESSAGE : errorCode.getDefaultMessage());
        String traceId = TraceContext.currentOrNew();
        if (status >= 500) {
            log.error("框架异常 traceId={}, status={}", traceId, status, exception);
        }
        return ApiErrorResponses.entity(errorCode, String.valueOf(status), message, status, null, traceId);
    }

    // ---------------- 兜底 ----------------

    @ExceptionHandler(Exception.class)
    public ResponseEntity<Response<Void>> handleUnexpected(Exception exception, HttpServletResponse response) {
        if (response.isCommitted()) {
            log.error("响应已提交，跳过错误体写入 traceId={}", TraceContext.currentOrNew(), exception);
            return null;
        }
        String traceId = TraceContext.currentOrNew();
        log.error("未捕获异常 traceId={}", traceId, exception);
        return ApiErrorResponses.entity(ApiErrorCode.INTERNAL, "500", null, 500, null, traceId);
    }

    // ---------------- 映射工具 ----------------

    /** 框架/容器只提供状态时的统一映射；406 归到媒体类型错误家族。 */
    public static ApiErrorCode errorCodeForStatus(int status) {
        if (status == 406) {
            return ApiErrorCode.UNSUPPORTED_MEDIA_TYPE;
        }
        return ApiErrorCode.fromStatus(status);
    }

    public static ApiErrorCode authErrorCode(String code) {
        if ("LOGIN_FAILED".equals(code)) {
            return ApiErrorCode.AUTH_FAILED;
        }
        if (code != null && EXPIRED_AUTH_CODES.contains(code)) {
            return ApiErrorCode.AUTH_EXPIRED;
        }
        return ApiErrorCode.AUTH_REQUIRED;
    }

    static ApiErrorCode fileErrorCode(String code) {
        if ("FILE_SESSION_FORBIDDEN".equals(code) || "FILE_NOT_FOUND".equals(code)) {
            return ApiErrorCode.NOT_FOUND;
        }
        if ("FILE_TOO_LARGE".equals(code)) {
            return ApiErrorCode.FILE_TOO_LARGE;
        }
        if ("FILE_UPLOAD_BUSY".equals(code)) {
            return ApiErrorCode.RATE_LIMITED;
        }
        return ApiErrorCode.CONFLICT;
    }

    /** 只有真正的可读文案才透出；空值或裸业务码回退到默认文案。 */
    private static String curated(String message, String code, ApiErrorCode errorCode) {
        if (message == null || message.isBlank() || message.equals(code)) {
            return errorCode.getDefaultMessage();
        }
        return message;
    }
}
