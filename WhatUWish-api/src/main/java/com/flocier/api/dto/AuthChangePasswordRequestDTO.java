package com.flocier.api.dto;

import lombok.Data;

/** 改密请求；只接受旧密码与新密码，不接受客户端指定用户。 */
@Data
public class AuthChangePasswordRequestDTO {
    private String oldPassword;
    private String newPassword;
}
