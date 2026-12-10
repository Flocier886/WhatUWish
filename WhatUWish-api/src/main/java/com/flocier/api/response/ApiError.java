package com.flocier.api.response;

import com.fasterxml.jackson.annotation.JsonInclude;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.io.Serializable;
import java.util.Map;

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
    /** 可选结构化上下文；只有可安全展示的稳定标识会写入，例如并发冲突的已有 Run。 */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    private Map<String, Object> details;
}
