package com.flocier.api.dto;

import lombok.Data;

/** 登录请求。 */
@Data
public class AuthLoginRequestDTO {
    private String loginName;
    private String password;
}
