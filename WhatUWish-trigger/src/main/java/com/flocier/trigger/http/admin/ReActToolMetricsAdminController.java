package com.flocier.trigger.http.admin;

import com.flocier.api.response.Response;
import com.flocier.domain.agent.runtime.agent.react.ReActToolBatchExecutor;
import com.flocier.types.enums.ResponseCode;
import jakarta.annotation.Resource;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

/**
 * 工具执行器容量指标。路径位于 /api/v1/admin/**，由统一认证过滤器校验登录与 ADMIN 角色。
 * 返回体只包含计数、耗时与 userId/runId/traceId，不包含工具参数或 observation。
 */
@RestController
@RequestMapping("/api/v1/admin/runtime")
public class ReActToolMetricsAdminController {

    @Resource
    private ReActToolBatchExecutor toolBatchExecutor;

    @GetMapping("/tool-executor-metrics")
    public Response<Map<String, Object>> metrics(@RequestParam(name = "userId", required = false) String userId,
                                                 @RequestParam(name = "runId", required = false) String runId,
                                                 @RequestParam(name = "traceId", required = false) String traceId,
                                                 @RequestParam(name = "limit", required = false, defaultValue = "100") Integer limit) {
        Map<String, Object> data = toolBatchExecutor.metricsSnapshot(
                userId, runId, traceId, limit == null ? 100 : limit);
        return Response.<Map<String, Object>>builder()
                .code(ResponseCode.SUCCESS.getCode())
                .info("查询成功")
                .data(data)
                .build();
    }
}
