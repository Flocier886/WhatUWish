package com.flocier.trigger.http.support;

import com.flocier.types.exception.ApiErrorCode;

import java.util.Optional;

/**
 * 图片工作台只有 request/history 两类校验错误会到达 HTTP 400；
 * 执行期失败由 domain 收敛为 200 in-band 结果，不在这里伪造 5xx。
 */
public final class ImageWorkbenchErrorMapper {

    private ImageWorkbenchErrorMapper() {
    }

    public record Mapping(ApiErrorCode errorCode, String message) {
    }

    public static Optional<Mapping> httpBadRequest(String workbenchErrorCode) {
        if ("image_generation_request_invalid".equals(workbenchErrorCode)) {
            return Optional.of(new Mapping(ApiErrorCode.VALIDATION_FAILED, "请求参数有误，请检查后重试"));
        }
        if ("image_generation_history_invalid".equals(workbenchErrorCode)) {
            return Optional.of(new Mapping(ApiErrorCode.VALIDATION_FAILED, "查询参数有误，请检查后重试"));
        }
        return Optional.empty();
    }
}
