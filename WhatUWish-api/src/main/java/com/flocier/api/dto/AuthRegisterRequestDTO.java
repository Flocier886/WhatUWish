package com.flocier.api.dto;

import lombok.Data;

/** 注册请求；密码只在请求体中出现，不回显、不落日志。 */
@Data
public class AuthRegisterRequestDTO {
    private String loginName;
    private String password;
    private String nickname;
}
