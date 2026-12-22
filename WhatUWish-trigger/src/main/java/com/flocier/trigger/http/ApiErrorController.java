package com.flocier.trigger.http;

import com.flocier.api.response.Response;
import com.flocier.trigger.http.support.ApiErrorResponses;
import com.flocier.trigger.http.support.TraceContext;
import com.flocier.types.exception.ApiErrorCode;
import jakarta.servlet.RequestDispatcher;
import jakarta.servlet.http.HttpServletRequest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.web.servlet.error.ErrorController;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 取代 Boot 的 BasicErrorController：未知路径/容器错误统一返回 JSON envelope，
 * 不输出 HTML 白页；异常详情只进日志，不进 body。
 */
@RestController
public class ApiErrorController implements ErrorController {

    private static final Logger log = LoggerFactory.getLogger(ApiErrorController.class);

    @RequestMapping("/error")
    public ResponseEntity<Response<Void>> error(HttpServletRequest request) {
        int status = status(request);
        String traceId = TraceContext.currentOrNew();
        logIfNeeded(request, status, traceId);
        ApiErrorCode errorCode = ApiExceptionHandler.errorCodeForStatus(status);
        String legacyCode = String.valueOf(status);
        String message = switch (status) {
            case 404 -> "请求的接口不存在";
            case 400 -> "请求参数有误，请检查后重试";
            case 406 -> ApiExceptionHandler.NOT_ACCEPTABLE_MESSAGE;
            default -> errorCode.getDefaultMessage();
        };
        return ApiErrorResponses.entity(errorCode, legacyCode, message, status, null, traceId);
    }

    private int status(HttpServletRequest request) {
        Object value = request.getAttribute(RequestDispatcher.ERROR_STATUS_CODE);
        if (value instanceof Integer code && code >= 400) {
            return code;
        }
        if (value instanceof Number number) {
            int code = number.intValue();
            if (code >= 400) {
                return code;
            }
        }
        return 500;
    }

    private void logIfNeeded(HttpServletRequest request, int status, String traceId) {
        Object exception = request.getAttribute(RequestDispatcher.ERROR_EXCEPTION);
        if (status >= 500) {
            if (exception instanceof Throwable throwable) {
                log.error("容器错误 traceId={}, status={}, path={}", traceId, status,
                        request.getAttribute(RequestDispatcher.ERROR_REQUEST_URI), throwable);
            } else {
                log.error("容器错误 traceId={}, status={}, path={}", traceId, status,
                        request.getAttribute(RequestDispatcher.ERROR_REQUEST_URI));
            }
        } else if (exception instanceof Throwable throwable) {
            log.warn("请求分发错误 traceId={}, status={}, path={}, detail={}", traceId, status,
                    request.getAttribute(RequestDispatcher.ERROR_REQUEST_URI), throwable.toString());
        }
    }
}
