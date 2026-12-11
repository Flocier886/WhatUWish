package com.flocier.api.dto;

import lombok.Data;

/** 管理端启停请求；只接受 ENABLED / DISABLED，其他值由服务层返回 400。 */
@Data
public class AdminUserAccountStatusRequestDTO {
    private String status;
}
