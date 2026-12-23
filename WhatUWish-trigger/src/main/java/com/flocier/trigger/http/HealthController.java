package com.flocier.trigger.http;

import com.flocier.api.response.Response;
import com.flocier.types.enums.ResponseCode;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

/**
 * 容器健康检查入口：无认证、无数据库查询，只证明 Java 进程已完成启动并接收 HTTP 请求。
 * 路径已在 AuthenticationFilter 的公开白名单中；compose 的 whatuwish-app healthcheck 依赖此端点。
 */
@RestController
public class HealthController {

    @GetMapping("/api/v1/health")
    public Response<Map<String, String>> health() {
        return Response.<Map<String, String>>builder()
                .code(ResponseCode.SUCCESS.getCode())
                .info(ResponseCode.SUCCESS.getInfo())
                .data(Map.of("status", "UP"))
                .build();
    }
}
