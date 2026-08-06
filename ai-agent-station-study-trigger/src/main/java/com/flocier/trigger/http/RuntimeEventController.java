package com.flocier.trigger.http;

import com.flocier.api.dto.AutoAgentRequestDTO;
import com.flocier.api.dto.RuntimeAgentResponseDTO;
import com.flocier.api.response.Response;
import com.flocier.application.agent.execute.AgentExecuteCommand;
import com.flocier.application.agent.runtimeevent.RuntimeAgentCatalog;
import com.flocier.application.agent.runtimeevent.RuntimeAgentDescriptor;
import com.flocier.application.agent.runtimeevent.RuntimeAgentExecutionService;
import com.flocier.application.agent.runtimeevent.RuntimeEventScope;
import com.flocier.application.agent.runtimeevent.RuntimeEventSessionRegistry;
import com.flocier.application.agent.runtimeevent.RuntimeEventSseEmitterSubscription;
import com.flocier.application.agent.runtimeevent.history.RuntimeHistoryQueryService;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeRunReplayDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionHistoryDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionSummaryDTO;
import jakarta.annotation.Resource;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.CrossOrigin;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyEmitter;

import java.util.List;
import java.util.UUID;

/** RuntimeEvent v1 的独立 SSE 入口；旧 auto_agent 接口保持原语义。 */
@RestController
@RequestMapping("/api/v1/runtime-events")
@CrossOrigin(origins = "*", allowedHeaders = "*", exposedHeaders = {"X-Run-Id", "X-Request-Id"}, methods = {RequestMethod.GET, RequestMethod.POST, RequestMethod.OPTIONS})
public class RuntimeEventController {
    @Resource private RuntimeAgentCatalog runtimeAgentCatalog;
    @Resource private RuntimeAgentExecutionService runtimeAgentExecutionService;
    @Resource private RuntimeEventSessionRegistry runtimeEventSessionRegistry;
    @Resource private RuntimeHistoryQueryService runtimeHistoryQueryService;

    /**
     * 返回 Runtime Event API 实际可以启动的能力，不读取旧 ai_agent 配置表。
     */
    @GetMapping("agents")
    public Response<List<RuntimeAgentResponseDTO>> listRuntimeAgents() {
        List<RuntimeAgentResponseDTO> agents = runtimeAgentCatalog.listAvailableAgents().stream()
                .map(this::toResponse)
                .toList();
        return Response.<List<RuntimeAgentResponseDTO>>builder()
                .code("0000")
                .info("查询成功")
                .data(agents)
                .build();
    }

    /**
     * 本地单用户历史入口。当前没有登录上下文，但查询仍只按精确 sessionId 读取，
     * 后续接入身份后应在 RuntimeHistoryQueryService 的统一边界补充归属校验。
     */
    @GetMapping("sessions")
    public Response<List<RuntimeSessionSummaryDTO>> listSessions(
            @RequestParam(name = "limit", required = false) Integer limit) {
        return Response.<List<RuntimeSessionSummaryDTO>>builder()
                .code("0000").info("查询成功").data(runtimeHistoryQueryService.listSessions(limit)).build();
    }

    @GetMapping("sessions/{sessionId}")
    public ResponseEntity<Response<RuntimeSessionHistoryDTO>> sessionDetail(
            @PathVariable("sessionId") String sessionId, @RequestParam(name = "limit", required = false) Integer limit) {
        return runtimeHistoryQueryService.findSession(sessionId, limit)
                .map(detail -> ResponseEntity.ok(Response.<RuntimeSessionHistoryDTO>builder()
                        .code("0000").info("查询成功").data(detail).build()))
                .orElseGet(() -> notFound("未找到该会话历史"));
    }

    @GetMapping("runs/{runId}")
    public ResponseEntity<Response<RuntimeRunReplayDTO>> runDetail(@PathVariable("runId") String runId) {
        return runtimeHistoryQueryService.findRun(runId)
                .map(detail -> ResponseEntity.ok(Response.<RuntimeRunReplayDTO>builder()
                        .code("0000").info("查询成功").data(detail).build()))
                .orElseGet(() -> notFound("未找到该运行历史"));
    }

    @PostMapping(value = "run", produces = "text/event-stream")
    public ResponseBodyEmitter run(@RequestBody AutoAgentRequestDTO request, HttpServletResponse response) throws Exception {
        // 在写入 SSE 响应前验证目录，避免不支持的 agentId 建立一条永远不会产出事件的连接。
        runtimeAgentCatalog.requireAvailableAgent(request.getAiAgentId());
        response.setContentType("text/event-stream");
        response.setCharacterEncoding("UTF-8");
        response.setHeader("Cache-Control", "no-cache");
        response.setHeader("Connection", "keep-alive");

        String requestId = UUID.randomUUID().toString();
        String runId = UUID.randomUUID().toString();
        // 浏览器在读取首个 SSE 事件前先建立 Run，避免首事件与前端建档竞争。
        response.setHeader("X-Run-Id", runId);
        response.setHeader("X-Request-Id", requestId);
        ResponseBodyEmitter emitter = new ResponseBodyEmitter(0L);
        RuntimeEventScope scope = new RuntimeEventScope(request.getSessionId(), runId, requestId, request.getAiAgentId());
        RuntimeEventSseEmitterSubscription.open(emitter, runtimeEventSessionRegistry, scope);
        AgentExecuteCommand command = AgentExecuteCommand.builder()
                .aiAgentId(request.getAiAgentId()).message(request.getMessage()).sessionId(request.getSessionId())
                .maxStep(request.getMaxStep()).requestId(requestId).runId(runId).build();
        runtimeAgentExecutionService.dispatch(command);
        return emitter;
    }

    private RuntimeAgentResponseDTO toResponse(RuntimeAgentDescriptor agent) {
        return RuntimeAgentResponseDTO.builder()
                .agentId(agent.getAgentId())
                .displayName(agent.getDisplayName())
                .description(agent.getDescription())
                .runtimeKind(agent.getRuntimeKind())
                .available(agent.isAvailable())
                .build();
    }

    private <T> ResponseEntity<Response<T>> notFound(String message) {
        return ResponseEntity.status(HttpStatus.NOT_FOUND)
                .body(Response.<T>builder().code("404").info(message).build());
    }
}
