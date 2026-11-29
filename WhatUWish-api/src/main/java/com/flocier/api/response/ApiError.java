package com.flocier.api.response;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.io.Serializable;

/** 失败响应的稳定错误结构；只在失败时出现，顶层 code/info 继续兼容旧客户端。 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class ApiError implements Serializable {

    private static final long serialVersionUID = 4198071665832661624L;

    private String code;
    private String message;
    private boolean retryable;
    private String traceId;
    private String action;
}
