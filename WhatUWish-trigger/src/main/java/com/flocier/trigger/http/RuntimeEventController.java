package com.flocier.trigger.http;

import com.flocier.api.dto.AutoAgentRequestDTO;
import com.flocier.api.dto.RuntimeAgentResponseDTO;
import com.flocier.api.response.Response;
import com.flocier.application.agent.execute.AgentExecuteCommand;
import com.flocier.trigger.http.support.ApiErrorResponses;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import com.flocier.types.exception.ApiErrorCode;
import com.flocier.application.agent.file.ConversationFileService;
import com.flocier.application.agent.file.ConversationFileSessionService;
import com.flocier.application.agent.catalog.RuntimeAgentCatalog;
import com.flocier.application.agent.catalog.RuntimeAgentDescriptor;
import com.flocier.application.agent.execute.RuntimeAgentExecutionService;
import com.flocier.application.agent.execute.cancel.RunCancelResultDTO;
import com.flocier.application.agent.execute.cancel.RunCancellationService;
import com.flocier.application.agent.execute.cancel.RunNotCancellableException;
import com.flocier.application.agent.desktopcontrol.DesktopControlApplicationService;
import com.flocier.domain.agent.runtime.event.DesktopControlPayload;
import com.flocier.domain.agent.runtime.desktopcontrol.DesktopControlRecord;
import com.flocier.application.agent.runtimeevent.live.RuntimeEventScope;
import com.flocier.application.agent.runtimeevent.live.RuntimeEventSessionRegistry;
import com.flocier.application.agent.runtimeevent.history.RuntimeHistoryQueryService;
import com.flocier.application.agent.runtimeevent.history.SessionLifecycleService;
import com.flocier.application.agent.runtimeevent.history.dto.DeleteSessionResultDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeRunReplayDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionHistoryDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionPageDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionSummaryDTO;
import com.flocier.application.agent.runtimeevent.history.dto.SessionUpdateCommand;
import jakarta.annotation.Resource;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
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
public class RuntimeEventController {
    @Resource private RuntimeAgentCatalog runtimeAgentCatalog;
    @Resource private RuntimeAgentExecutionService runtimeAgentExecutionService;
    @Resource private RunCancellationService runCancellationService;
    @Resource private RuntimeEventSessionRegistry runtimeEventSessionRegistry;
    @Resource private RuntimeHistoryQueryService runtimeHistoryQueryService;
    @Resource private SessionLifecycleService sessionLifecycleService;
    @Resource private ConversationFileSessionService conversationFileSessionService;
    @Resource private ConversationFileService conversationFileService;
    @Resource private DesktopControlApplicationService desktopControlApplicationService;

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

    /** 历史入口；归属过滤与跨用户拒绝统一收口在 RuntimeHistoryQueryService。 */
    @GetMapping("sessions")
    public Response<RuntimeSessionPageDTO> listSessions(
            @RequestParam(name = "limit", required = false) Integer limit,
            @RequestParam(name = "after", required = false) String after,
            @RequestParam(name = "q", required = false) String q,
            @RequestParam(name = "archived", required = false, defaultValue = "false") boolean archived) {
        return Response.<RuntimeSessionPageDTO>builder()
                .code("0000").info("查询成功")
                .data(runtimeHistoryQueryService.listSessions(limit, after, q, archived)).build();
    }

    /** 改名/置顶/归档；开关关闭时返回 503，不触碰未迁移的表结构。 */
    @PatchMapping("sessions/{sessionId}")
    public ResponseEntity<Response<RuntimeSessionSummaryDTO>> updateSession(
            @PathVariable("sessionId") String sessionId,
            @RequestBody(required = false) SessionUpdateRequest request) {
        if (!sessionLifecycleService.isEnabled()) {
            return featureUnavailable();
        }
        RuntimeSessionSummaryDTO session = sessionLifecycleService.update(sessionId, new SessionUpdateCommand(
                request == null ? null : request.title(),
                request == null ? null : request.pinned(),
                request == null ? null : request.archived()));
        return ResponseEntity.ok(Response.<RuntimeSessionSummaryDTO>builder()
                .code("0000").info("更新成功").data(session).build());
    }

    /** 软删除会话并同步标记文件会话；重复删除幂等。 */
    @DeleteMapping("sessions/{sessionId}")
    public ResponseEntity<Response<DeleteSessionResultDTO>> deleteSession(
            @PathVariable("sessionId") String sessionId) {
        if (!sessionLifecycleService.isEnabled()) {
            return featureUnavailable();
        }
        DeleteSessionResultDTO result = sessionLifecycleService.delete(sessionId);
        return ResponseEntity.ok(Response.<DeleteSessionResultDTO>builder()
                .code("0000").info("会话已删除").data(result).build());
    }

    @GetMapping("sessions/{sessionId}")
    public ResponseEntity<Response<RuntimeSessionHistoryDTO>> sessionDetail(
            @PathVariable("sessionId") String sessionId,
            @RequestParam(name = "limit", required = false) Integer limit,
            @RequestParam(name = "after", required = false) String after) {
        return runtimeHistoryQueryService.findSession(sessionId, limit, after, true)
                .map(detail -> ResponseEntity.ok(Response.<RuntimeSessionHistoryDTO>builder()
                        .code("0000").info("查询成功").data(detail).build()))
                .orElseGet(() -> notFound("未找到该会话历史"));
    }

    @GetMapping("runs/{runId}")
    public ResponseEntity<Response<RuntimeRunReplayDTO>> runDetail(@PathVariable("runId") String runId) {
        var bare = runtimeHistoryQueryService.findRun(runId);
        if (bare.isEmpty()) return notFound("未找到该运行历史");
        return runtimeHistoryQueryService.findRun(runId, true)
                .map(detail -> ResponseEntity.ok(Response.<RuntimeRunReplayDTO>builder()
                        .code("0000").info("查询成功").data(detail).build()))
                .orElseGet(() -> notFound("未找到该运行历史"));
    }

    @PostMapping(value = "run", produces = "text/event-stream")
    public ResponseBodyEmitter run(@RequestBody AutoAgentRequestDTO request,
                                   HttpServletResponse response) throws Exception {
        // 在写入 SSE 响应前验证目录，避免不支持的 agentId 建立一条永远不会产出事件的连接。
        runtimeAgentCatalog.requireAvailableAgent(request.getAiAgentId());
        conversationFileSessionService.requireForRun(request.getSessionId(),
                request.getFileIds() != null && !request.getFileIds().isEmpty());
        // 请求只携带 fileId；服务端在建立 SSE Run 前固定已授权、仍可用的有序文件快照。
        var selectedFiles = conversationFileService.resolveSelection(request.getSessionId(),
                request.getFileIds());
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
                .userId(com.flocier.types.auth.UserRequestContext.requireUserId())
                .maxStep(request.getMaxStep()).requestId(requestId).runId(runId).build();
        command.setSelectedFiles(selectedFiles);
        runtimeAgentExecutionService.dispatch(command);
        return emitter;
    }

    /**
     * 停止本人的运行：200 accepted=true 表示已受理，200 accepted=false 表示已是终态；
     * 无活跃令牌返回显式 409，不存在/跨用户/已删除返回 404。
     */
    @PostMapping("runs/{runId}/cancel")
    public ResponseEntity<Response<RunCancelResultDTO>> cancelRun(@PathVariable("runId") String runId) {
        try {
            RunCancelResultDTO result = runCancellationService.cancel(runId);
            return ResponseEntity.ok(Response.<RunCancelResultDTO>builder()
                    .code("0000")
                    .info(result.accepted() ? "已请求停止" : "运行已结束")
                    .data(result)
                    .build());
        } catch (RunNotCancellableException exception) {
            return ApiErrorResponses.entity(ApiErrorCode.RUN_NOT_CANCELLABLE,
                    "RUN_NOT_CANCELLABLE", "该运行已经结束，无需停止。");
        }
    }

    @GetMapping("sessions/{sessionId}/desktop-controls")
    public Response<List<DesktopControlPayload>> desktopControls(@PathVariable("sessionId") String sessionId) {
        conversationFileSessionService.requireForRun(sessionId, false);
        return Response.<List<DesktopControlPayload>>builder().code("0000").info("查询成功")
                .data(desktopControlApplicationService.list(sessionId)).build();
    }

    @PostMapping("sessions/{sessionId}/desktop-controls/{controlId}/complete")
    public Response<DesktopControlPayload> completeDesktopControl(@PathVariable("sessionId") String sessionId,
            @PathVariable("controlId") String controlId) {
        conversationFileSessionService.requireForRun(sessionId, false);
        DesktopControlRecord record = desktopControlApplicationService.complete(sessionId, controlId);
        return Response.<DesktopControlPayload>builder().code("0000").info("操作已完成")
                .data(DesktopControlPayload.from(record)).build();
    }

    @PostMapping(value = "sessions/{sessionId}/desktop-controls/resume", produces = "text/event-stream")
    public ResponseBodyEmitter resumeDesktopControl(@PathVariable("sessionId") String sessionId,
            @RequestBody DesktopResumeRequest request,
            HttpServletResponse response) throws Exception {
        conversationFileSessionService.requireForRun(sessionId, false);
        DesktopControlRecord record = desktopControlApplicationService.requireResume(request.resumeRequestId());
        if (!sessionId.equals(record.getSessionId()))
            throw new ResourceAccessDeniedException("RESOURCE_NOT_FOUND", "运行不存在或已删除");
        runtimeAgentCatalog.requireAvailableAgent(record.getAgentId());
        response.setContentType("text/event-stream");
        response.setCharacterEncoding("UTF-8");
        response.setHeader("Cache-Control", "no-cache");
        response.setHeader("X-Run-Id", record.getResumeRunId());
        response.setHeader("X-Request-Id", record.getResumeRequestId());
        ResponseBodyEmitter emitter = new ResponseBodyEmitter(0L);
        RuntimeEventScope scope = new RuntimeEventScope(sessionId, record.getResumeRunId(),
                record.getResumeRequestId(), record.getAgentId());
        RuntimeEventSseEmitterSubscription.open(emitter, runtimeEventSessionRegistry, scope);
        try {
            desktopControlApplicationService.claimResume(sessionId, record.getResumeRequestId());
            runtimeAgentExecutionService.dispatchResume(AgentExecuteCommand.builder()
                    .aiAgentId(record.getAgentId()).sessionId(sessionId).message("")
                    .userId(com.flocier.types.auth.UserRequestContext.requireUserId())
                    .maxStep(record.getMaxStep()).requestId(record.getResumeRequestId())
                    .runId(record.getResumeRunId()).resumeControlId(record.getControlId()).build());
        } catch (RuntimeException failure) {
            emitter.completeWithError(failure);
            throw failure;
        }
        return emitter;
    }

    public record DesktopResumeRequest(String resumeRequestId) { }

    /** 三个字段都可选；至少一个由 case 层校验。 */
    public record SessionUpdateRequest(String title, Boolean pinned, Boolean archived) { }

    private <T> ResponseEntity<Response<T>> featureUnavailable() {
        return ApiErrorResponses.entity(ApiErrorCode.FEATURE_UNAVAILABLE, "503", "会话管理尚未启用");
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
        return ApiErrorResponses.entity(ApiErrorCode.NOT_FOUND, "404", message);
    }
}
