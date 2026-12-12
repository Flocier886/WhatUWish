package com.flocier.trigger.http;

import com.flocier.api.response.Response;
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
import org.springframework.web.servlet.NoHandlerFoundException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

/**
 * 唯一 HTTP 异常出口：业务异常 → 参数/路径/方法/媒体类型 → 状态异常归一 → 兜底。
 * 只输出 curated 安全文案；原始异常信息仅进日志，5xx 不回显 reason。
 */
@RestControllerAdvice
public class ApiExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(ApiExceptionHandler.class);
    private static final String BAD_INPUT_MESSAGE = "请求参数有误，请检查后重试";
    private static final String NOT_FOUND_MESSAGE = "请求的接口不存在";

    private static final Set<String> EXPIRED_AUTH_CODES = Set.of(
            "TOKEN_EXPIRED",
            "SESSION_EXPIRED",
            "SESSION_REVOKED",
            "REFRESH_TOKEN_MISSING",
            "REFRESH_TOKEN_INVALID",
            "REFRESH_TOKEN_REUSED"
    );

    // ---------------- 认证 / 授权 ----------------

    @ExceptionHandler(AuthenticationException.class)
    public ResponseEntity<Response<Void>> handleAuthentication(AuthenticationException exception) {
        ApiErrorCode errorCode = authErrorCode(exception.getCode());
        return ApiErrorResponses.entity(errorCode, exception.getCode(), curated(exception.getMessage(), exception.getCode(), errorCode));
    }

    /**
     * 登录失败限流：429 + 稳定业务码 + Retry-After 秒数。文案与普通登录失败保持同样克制，
     * 不携带账号是否存在等信息。
     */
    @ExceptionHandler(LoginRateLimitedException.class)
    public ResponseEntity<Response<Void>> handleLoginRateLimited(LoginRateLimitedException exception) {
        ApiErrorCode errorCode = ApiErrorCode.RATE_LIMITED;
        String traceId = TraceContext.currentOrNew();
        Response<Void> body = ApiErrorResponses.body(errorCode, exception.getCode(), exception.getMessage(),
                errorCode.getHttpStatus(), traceId);
        return ResponseEntity.status(errorCode.getHttpStatus())
                .contentType(MediaType.APPLICATION_JSON)
                .header(TraceContext.HEADER_NAME, traceId)
                .header(HttpHeaders.RETRY_AFTER, Long.toString(Math.max(1L, exception.getRetryAfterSeconds())))
                .body(body);
    }

    @ExceptionHandler(AuthorizationException.class)
    public ResponseEntity<Response<Void>> handleAuthorization(AuthorizationException exception) {
        return ApiErrorResponses.entity(ApiErrorCode.FORBIDDEN, exception.getCode(),
                curated(exception.getMessage(), exception.getCode(), ApiErrorCode.FORBIDDEN));
    }

    @ExceptionHandler(ResourceAccessDeniedException.class)
    public ResponseEntity<Response<Void>> handleResourceDenied(ResourceAccessDeniedException exception) {
        return ApiErrorResponses.entity(ApiErrorCode.NOT_FOUND, exception.getCode(),
                curated(exception.getMessage(), exception.getCode(), ApiErrorCode.NOT_FOUND));
    }

    @ExceptionHandler({AuthValidationException.class, PasswordPolicyException.class})
    public ResponseEntity<Response<Void>> handleAuthValidation(RuntimeException exception) {
        String code = exception instanceof AuthValidationException validation ? validation.getCode()
                : ((PasswordPolicyException) exception).getCode();
        return ApiErrorResponses.entity(ApiErrorCode.VALIDATION_FAILED, code,
                curated(exception.getMessage(), code, ApiErrorCode.VALIDATION_FAILED));
    }

    // ---------------- 显式业务异常 ----------------

    @ExceptionHandler(BadRequestException.class)
    public ResponseEntity<Response<Void>> handleBadRequest(BadRequestException exception) {
        return ApiErrorResponses.entity(ApiErrorCode.VALIDATION_FAILED, exception.getCode(),
                exception.getSafeMessage());
    }

    @ExceptionHandler(ConflictException.class)
    public ResponseEntity<Response<Void>> handleConflict(ConflictException exception) {
        return ApiErrorResponses.entity(ApiErrorCode.CONFLICT, exception.getCode(), exception.getSafeMessage(),
                concurrentRunDetails(exception));
    }

    /** 替代/回退的语义校验失败固定 422；通用 400 不吞掉更具体的业务码。 */
    @ExceptionHandler(SupersedeValidationException.class)
    public ResponseEntity<Response<Void>> handleSupersedeValidation(SupersedeValidationException exception) {
        return ApiErrorResponses.entity(ApiErrorCode.VALIDATION_FAILED, exception.getCode(),
                exception.getSafeMessage(), 422);
    }

    /** RUN_ALREADY_SUPERSEDED 额外暴露替代它的新 Run；SUPERSEDE_NOT_TAIL 暴露当前尾部。 */
    @ExceptionHandler(SupersedeConflictException.class)
    public ResponseEntity<Response<Void>> handleSupersedeConflict(SupersedeConflictException exception) {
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
    public ResponseEntity<Response<Void>> handleIllegalArgument(IllegalArgumentException exception) {
        log.warn("非法请求参数 traceId={}, detail={}", TraceContext.currentOrNew(), exception.getMessage());
        return ApiErrorResponses.entity(ApiErrorCode.VALIDATION_FAILED, "400", BAD_INPUT_MESSAGE);
    }

    // ---------------- 文件 / 产物 / 图片工作台 ----------------

    @ExceptionHandler(ConversationFileAccessException.class)
    public ResponseEntity<Response<Void>> handleConversationFile(ConversationFileAccessException exception) {
        String code = exception.getCode();
        return ApiErrorResponses.entity(fileErrorCode(code), code, FileErrorMessages.message(code));
    }

    @ExceptionHandler(ArtifactContentAccessException.class)
    public ResponseEntity<Response<Void>> handleArtifactContent(ArtifactContentAccessException exception) {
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
    public ResponseEntity<Response<Void>> handleImageWorkbench(WorkbenchImageGenerationException exception) {
        String code = exception.getErrorCode();
        ImageWorkbenchErrorMapper.Mapping mapping = ImageWorkbenchErrorMapper.httpBadRequest(code)
                .orElseGet(() -> {
                    log.warn("未归类的图片工作台异常 traceId={}, errorCode={}", TraceContext.currentOrNew(), code);
                    return new ImageWorkbenchErrorMapper.Mapping(ApiErrorCode.VALIDATION_FAILED, BAD_INPUT_MESSAGE);
                });
        return ApiErrorResponses.entity(mapping.errorCode(), code, mapping.message());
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
    public ResponseEntity<Response<Void>> handleInvalidRequest(Exception exception) {
        return ApiErrorResponses.entity(ApiErrorCode.VALIDATION_FAILED, "400", BAD_INPUT_MESSAGE);
    }

    @ExceptionHandler(MaxUploadSizeExceededException.class)
    public ResponseEntity<Response<Void>> handleMaxUploadSize(MaxUploadSizeExceededException exception) {
        return ApiErrorResponses.entity(ApiErrorCode.FILE_TOO_LARGE, "413", null);
    }

    @ExceptionHandler(MultipartException.class)
    public ResponseEntity<Response<Void>> handleMultipart(MultipartException exception) {
        if (exception.getCause() instanceof MaxUploadSizeExceededException) {
            return ApiErrorResponses.entity(ApiErrorCode.FILE_TOO_LARGE, "413", null);
        }
        return ApiErrorResponses.entity(ApiErrorCode.VALIDATION_FAILED, "400", BAD_INPUT_MESSAGE);
    }

    @ExceptionHandler(HttpRequestMethodNotSupportedException.class)
    public ResponseEntity<Response<Void>> handleMethodNotSupported(HttpRequestMethodNotSupportedException exception) {
        return ApiErrorResponses.entity(ApiErrorCode.METHOD_NOT_ALLOWED, "405", null);
    }

    @ExceptionHandler(HttpMediaTypeNotSupportedException.class)
    public ResponseEntity<Response<Void>> handleMediaTypeNotSupported(HttpMediaTypeNotSupportedException exception) {
        return ApiErrorResponses.entity(ApiErrorCode.UNSUPPORTED_MEDIA_TYPE, "415", null);
    }

    @ExceptionHandler({NoResourceFoundException.class, NoHandlerFoundException.class})
    public ResponseEntity<Response<Void>> handleNoHandler(Exception exception) {
        return ApiErrorResponses.entity(ApiErrorCode.NOT_FOUND, "404", NOT_FOUND_MESSAGE);
    }

    /** 携带状态码的框架异常按原状态归一；4xx 用该状态默认文案，5xx 一律固定文案。 */
    @ExceptionHandler(ErrorResponseException.class)
    public ResponseEntity<Response<Void>> handleErrorResponse(ErrorResponseException exception) {
        int status = exception.getStatusCode().value();
        ApiErrorCode errorCode = ApiErrorCode.fromStatus(status);
        String message = status >= 500 ? null : errorCode.getDefaultMessage();
        if (status >= 500) {
            log.error("框架异常 traceId={}, status={}", TraceContext.currentOrNew(), status, exception);
        }
        return ApiErrorResponses.entity(errorCode, String.valueOf(status), message, status);
    }

    // ---------------- 兜底 ----------------

    @ExceptionHandler(Exception.class)
    public ResponseEntity<Response<Void>> handleUnexpected(Exception exception, HttpServletResponse response) {
        if (response.isCommitted()) {
            log.error("响应已提交，跳过错误体写入 traceId={}", TraceContext.currentOrNew(), exception);
            return null;
        }
        log.error("未捕获异常 traceId={}", TraceContext.currentOrNew(), exception);
        return ApiErrorResponses.entity(ApiErrorCode.INTERNAL, "500", null);
    }

    // ---------------- 映射工具 ----------------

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
