package com.flocier.trigger.http;

import com.flocier.api.response.Response;
import com.flocier.application.agent.execute.inject.RunInjectResultDTO;
import com.flocier.application.agent.execute.inject.RunInjectService;
import jakarta.annotation.Resource;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 运行中指导入口。
 *
 * <p>未受理（new_run / cancelling / waiting_user_input）仍返回 HTTP 200 + code=0000，
 * 由 data.accepted=false 与 data.mode 告知前端；鉴权/归属/校验失败走统一异常出口
 * （401/404/400）。不新增 SSE 事件类型，也不修改 Run 起始与停止语义。</p>
 */
@RestController
@RequestMapping("/api/v1/runtime-events")
public class RunInjectController {

    @Resource
    private RunInjectService runInjectService;

    @PostMapping("runs/{runId}/inject")
    public Response<RunInjectResultDTO> inject(@PathVariable("runId") String runId,
                                               @RequestBody(required = false) RunInjectRequest request) {
        RunInjectResultDTO result = runInjectService.inject(runId, request == null ? null : request.text());
        return Response.<RunInjectResultDTO>builder()
                .code("0000")
                .info(result.accepted() ? "已加入运行指导" : result.message())
                .data(result)
                .build();
    }

    public record RunInjectRequest(String text) {
    }
}
