package com.flocier.trigger.http.auth;

import com.flocier.api.response.Response;
import com.flocier.types.auth.exception.AuthValidationException;
import com.flocier.types.auth.exception.AuthenticationException;
import com.flocier.types.auth.exception.AuthorizationException;
import com.flocier.types.auth.exception.PasswordPolicyException;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

/**
 * 认证与授权异常的统一响应：401 未认证、403 无权限、404 隐藏跨用户资源、
 * 400 参数或密码策略错误。响应只包含稳定错误码与安全文案。
 */
@RestControllerAdvice
public class AuthExceptionHandler {

    @ExceptionHandler(AuthenticationException.class)
    public ResponseEntity<Response<Void>> handleAuthentication(AuthenticationException exception) {
        return build(HttpStatus.UNAUTHORIZED, exception.getCode(), exception.getMessage());
    }

    @ExceptionHandler(AuthorizationException.class)
    public ResponseEntity<Response<Void>> handleAuthorization(AuthorizationException exception) {
        return build(HttpStatus.FORBIDDEN, exception.getCode(), exception.getMessage());
    }

    @ExceptionHandler(ResourceAccessDeniedException.class)
    public ResponseEntity<Response<Void>> handleResourceDenied(ResourceAccessDeniedException exception) {
        return build(HttpStatus.NOT_FOUND, exception.getCode(), exception.getMessage());
    }

    @ExceptionHandler(AuthValidationException.class)
    public ResponseEntity<Response<Void>> handleValidation(AuthValidationException exception) {
        return build(HttpStatus.BAD_REQUEST, exception.getCode(), exception.getMessage());
    }

    @ExceptionHandler(PasswordPolicyException.class)
    public ResponseEntity<Response<Void>> handlePasswordPolicy(PasswordPolicyException exception) {
        return build(HttpStatus.BAD_REQUEST, exception.getCode(), exception.getMessage());
    }

    private ResponseEntity<Response<Void>> build(HttpStatus status, String code, String info) {
        return ResponseEntity.status(status).body(Response.<Void>builder().code(code).info(info).build());
    }
}
