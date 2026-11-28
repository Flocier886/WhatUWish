package com.flocier.api.dto;

import lombok.AllArgsConstructor;
import lombok.Data;

/** 登录/注册/刷新的响应；刷新令牌只通过 HttpOnly Cookie 下发，不出现在响应体。 */
@Data
@AllArgsConstructor
public class AuthTokenResponseDTO {
    private String accessToken;
    private long expiresIn;
    private AuthAccountResponseDTO account;
}
