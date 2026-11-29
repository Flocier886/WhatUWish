package com.flocier.api.response;

import com.fasterxml.jackson.annotation.JsonInclude;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.io.Serializable;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class Response<T> implements Serializable {

    private static final long serialVersionUID = 7000723935764546321L;

    private String code;
    private String info;
    private T data;

    /** 失败时出现；成功响应不输出该字段，保持 code/info/data 的旧结构。 */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    private ApiError error;

}
