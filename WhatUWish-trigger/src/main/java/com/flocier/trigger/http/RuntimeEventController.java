package com.flocier.trigger.http;

import com.flocier.api.dto.AutoAgentRequestDTO;
import com.flocier.api.dto.RuntimeAgentResponseDTO;
import com.flocier.api.dto.RuntimeRunRevertResponseDTO;
import com.flocier.api.response.Response;
import com.flocier.application.agent.authorization.ConversationSessionAuthorizationService;
import com.flocier.application.agent.execute.AgentExecuteCommand;
import com.flocier.trigger.http.support.ApiErrorResponses;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import com.flocier.types.exception.ApiErrorCode;
import com.flocier.application.agent.file.ConversationFileService;
import com.flocier.application.agent.file.ConversationFileSessionService;
import com.flocier.application.agent.catalog.RuntimeAgentCatalog;
import com.flocier.application.agent.catalog.RuntimeAgentDescriptor;
import com.flocier.application.agent.execute.RuntimeAgentExecutionService;
import com.flocier.application.agent.execute.cancel.RunCancelResultDTO;
import com.flocier.application.agent.execute.cancel.RunCancellationRegistry;
import com.flocier.application.agent.execute.cancel.RunCancellationService;
import com.flocier.application.agent.execute.cancel.RunNotCancellableException;
import com.flocier.application.agent.desktopcontrol.DesktopControlApplicationService;
import com.flocier.application.agent.userinput.UserInputAnswerCommand;
import com.flocier.application.agent.userinput.UserInputAnswerResultDTO;
import com.flocier.application.agent.userinput.UserInputApplicationService;
import com.flocier.application.agent.userinput.UserInputFeatureUnavailableException;
import com.flocier.application.agent.userinput.UserInputRequestDTO;
import com.flocier.domain.agent.runtime.event.DesktopControlPayload;
import com.flocier.domain.agent.runtime.userinput.UserInputAnswer;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRecord;
import com.flocier.types.exception.BadRequestException;
import com.flocier.types.exception.BizException;
import com.flocier.types.exception.ConflictException;
import com.flocier.domain.agent.runtime.desktopcontrol.DesktopControlRecord;
import com.flocier.application.agent.runtimeevent.follow.SessionFollowApplicationService;
import com.flocier.application.agent.runtimeevent.follow.SessionFollowTarget;
import com.flocier.application.agent.runtimeevent.live.RuntimeEventScope;
import com.flocier.application.agent.runtimeevent.live.RuntimeEventSessionRegistry;
import com.flocier.application.agent.runtimeevent.history.RuntimeHistoryQueryService;
import com.flocier.application.agent.runtimeevent.history.SessionLifecycleService;
import com.flocier.application.agent.runtimeevent.history.dto.DeleteSessionResultDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeRunReplayDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionHistoryDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionPageDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionRunsDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionSummaryDTO;
import com.flocier.application.agent.runtimeevent.history.dto.SessionUpdateCommand;
import com.flocier.application.agent.runtimeevent.supersede.RunRevertResult;
import com.flocier.application.agent.runtimeevent.supersede.RunSessionMutex;
import com.flocier.application.agent.runtimeevent.supersede.RunSupersessionService;
import com.flocier.application.agent.runtimeevent.supersede.SupersedeMode;
import com.flocier.application.agent.runtimeevent.supersede.SupersedePreparation;
import com.flocier.application.agent.runtimeevent.supersede.SupersedeValidationException;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import jakarta.annotation.Resource;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyEmitter;

import java.util.List;
import java.util.UUID;
import java.util.concurrent.locks.ReentrantLock;

import lombok.extern.slf4j.Slf4j;
import org.springframework.util.StringUtils;

/** RuntimeEvent v1 的独立 SSE 入口；旧 auto_agent 接口保持原语义。 */
@Slf4j
@RestController
@RequestMapping("/api/v1/runtime-events")
public class RuntimeEventController {
    @Resource private RuntimeAgentCatalog runtimeAgentCatalog;
    @Resource private RuntimeAgentExecutionService runtimeAgentExecutionService;
    @Resource private RunCancellationService runCancellationService;
    @Resource private RunCancellationRegistry runCancellationRegistry;
    @Resource private RuntimeEventSessionRegistry runtimeEventSessionRegistry;
    @Resource private RuntimeHistoryQueryService runtimeHistoryQueryService;
    @Resource private SessionFollowApplicationService sessionFollowApplicationService;
    @Resource private SessionLifecycleService sessionLifecycleService;
    @Resource private ConversationFileSessionService conversationFileSessionService;
    @Resource private ConversationFileService conversationFileService;
    @Resource private ConversationSessionAuthorizationService conversationSessionAuthorizationService;
    @Resource private DesktopControlApplicationService desktopControlApplicationService;
    @Resource private UserInputApplicationService userInputApplicationService;
    @Resource private RunSupersessionService runSupersessionService;
    @Resource private RunSessionMutex runSessionMutex;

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
            @RequestParam(name = "after", required = false) String after,
            @RequestParam(name = "includeSuperseded", required = false, defaultValue = "false")
            boolean includeSuperseded) {
        return runtimeHistoryQueryService.findSession(sessionId, limit, after, true, includeSuperseded)
                .map(detail -> ResponseEntity.ok(Response.<RuntimeSessionHistoryDTO>builder()
                        .code("0000").info("查询成功").data(detail).build()))
                .orElseGet(() -> notFound("未找到该会话历史"));
    }

    /**
     * 会话 Run 摘要：首屏与导航的轻量读法，只返回账本摘要，不装配任何回放事件。
     * 归属、分页、排序与替代过滤与旧会话详情完全一致；旧详情端点保持不变。
     */
    @GetMapping("sessions/{sessionId}/runs")
    public ResponseEntity<Response<RuntimeSessionRunsDTO>> sessionRunSummaries(
            @PathVariable("sessionId") String sessionId,
            @RequestParam(name = "limit", required = false) Integer limit,
            @RequestParam(name = "after", required = false) String after,
            @RequestParam(name = "includeSuperseded", required = false, defaultValue = "false")
            boolean includeSuperseded) {
        return runtimeHistoryQueryService.findSessionRunSummaries(sessionId, limit, after, includeSuperseded)
                .map(page -> ResponseEntity.ok(Response.<RuntimeSessionRunsDTO>builder()
                        .code("0000").info("查询成功").data(page).build()))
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

    /**
     * 只读续流端点：先订阅并缓冲实时事件，再补发已持久化 replay，合并去重后按 sequence 发送。
     *
     * <p>终态 Run、或同进程 worker 已结束的 Run 只补发已持久化事件后关闭，不创建内存会话。
     * 跨用户与不存在统一 404，不泄露资源存在性。</p>
     */
    @GetMapping(value = "runs/{runId}/events", produces = "text/event-stream")
    public ResponseBodyEmitter resumeRunEvents(@PathVariable("runId") String runId,
            @RequestHeader(name = "Last-Event-ID", required = false) String lastEventId,
            HttpServletResponse response) {
        RuntimeRunReplayDTO run = runtimeHistoryQueryService.findRun(runId)
                .orElseThrow(() -> new ResourceAccessDeniedException("RESOURCE_NOT_FOUND", "运行不存在或已删除"));
        return streamRunEvents(run, lastEventId, false, response);
    }

    /**
     * 会话级只读跟随流：不创建 Run，按 sessionId 解析当前应跟随的 Run。
     *
     * <p>有活跃 Run 时等价订阅该 Run 的实时流并从游标后续发；无活跃 Run 时回放最近一个
     * Run 的已落账事件，推送终态后关闭。游标来自其它 Run 时只跟随该 Run，不混流。
     * 跨用户 / 不存在统一 404，响应头 {@code X-Run-Id} 标明当前跟随的 Run。</p>
     */
    @GetMapping(value = "sessions/{sessionId}/events", produces = "text/event-stream")
    public ResponseBodyEmitter followSessionEvents(@PathVariable("sessionId") String sessionId,
            @RequestParam(name = "lastEventId", required = false) String lastEventIdQuery,
            @RequestHeader(name = "Last-Event-ID", required = false) String lastEventIdHeader,
            HttpServletResponse response) {
        // 沿用旧客户端习惯：显式 query 优先，其次标准 SSE 头。
        String lastEventId = StringUtils.hasText(lastEventIdQuery) ? lastEventIdQuery : lastEventIdHeader;
        SessionFollowTarget target = sessionFollowApplicationService.resolve(sessionId, lastEventId);
        return streamRunEvents(target.run(), lastEventId, true, response);
    }

    /**
     * Run 级与会话级跟随流共用的 SSE 写出协议。
     *
     * <p>终态 Run、或非终态但没有同进程 worker（进程重启遗留）只补发已持久化事件后关闭，
     * 不创建内存会话。活跃 Run 先挂接实时会话再补发 replay，保证断线窗口不丢帧。</p>
     */
    private ResponseBodyEmitter streamRunEvents(RuntimeRunReplayDTO run, String lastEventId,
                                                boolean exposeRunId, HttpServletResponse response) {
        response.setContentType("text/event-stream");
        response.setCharacterEncoding("UTF-8");
        response.setHeader("Cache-Control", "no-cache");
        response.setHeader("Connection", "keep-alive");
        if (exposeRunId) {
            response.setHeader("X-Run-Id", run.getRunId());
        }
        ResponseBodyEmitter emitter = new ResponseBodyEmitter(0L);
        String runId = run.getRunId();
        // 终态 Run 不创建内存会话；非终态但没有同进程 worker（进程重启遗留）同样只补发。
        if (!"RUNNING".equalsIgnoreCase(run.getStatus()) || runCancellationRegistry.find(runId).isEmpty()) {
            RuntimeEventSseEmitterSubscription.writeReplayOnly(emitter, run, lastEventId);
            return emitter;
        }
        // 原 SSE 连接断开后实时会话会随订阅者一起释放；worker 仍在本进程时必须重新挂接，
        // 否则后续 publish 会因“无活跃会话”被丢弃，续流永远等不到实时事件。
        RuntimeEventSseEmitterSubscription.Resume stream;
        try {
            // 会话跟随流的 live 帧 id 使用会话 seq；per-run 端点保持 eventId。
            stream = RuntimeEventSseEmitterSubscription.Resume.open(
                    emitter, runtimeEventSessionRegistry, run, true, exposeRunId);
        } catch (RuntimeException failure) {
            log.warn("runtime resume attach failed, falling back to replay only, runId={}, errorType={}",
                    runId, failure.getClass().getSimpleName());
            RuntimeEventSseEmitterSubscription.writeReplayOnly(emitter, run, lastEventId);
            return emitter;
        }
        try {
            RuntimeRunReplayDTO fresh = runtimeHistoryQueryService.findRun(runId).orElse(run);
            boolean workerAlive = runCancellationRegistry.find(runId).isPresent();
            stream.begin(fresh, lastEventId, workerAlive);
        } catch (RuntimeException failure) {
            log.warn("runtime resume stream failed after headers sent, runId={}, errorType={}",
                    runId, failure.getClass().getSimpleName());
            stream.close();
        }
        return emitter;
    }

    @PostMapping(value = "run", produces = "text/event-stream")
    public ResponseBodyEmitter run(@RequestBody AutoAgentRequestDTO request,
                                   HttpServletResponse response) throws Exception {
        // OM-14/D044：直接调用与 UI 使用同一 JSON 契约；字段缺失/不支持的 Agent 统一 400 JSON 外壳，
        // 在写 SSE 响应头或创建 Run 之前拒绝，避免把参数错误伪造成 500 或空流。
        if (request == null || !StringUtils.hasText(request.getAiAgentId())
                || !StringUtils.hasText(request.getSessionId())) {
            throw new BadRequestException("VALIDATION_FAILED", "运行请求缺少必填字段：aiAgentId/sessionId");
        }
        // 在写入 SSE 响应前验证目录，避免不支持的 agentId 建立一条永远不会产出事件的连接。
        try {
            runtimeAgentCatalog.requireAvailableAgent(request.getAiAgentId());
        } catch (BizException unavailable) {
            throw new BadRequestException("UNSUPPORTED_AGENT", "当前运行接口不支持该 Agent");
        }
        AuthenticatedUser user = UserRequestContext.require();
        conversationFileSessionService.requireForRun(request.getSessionId(),
                request.getFileIds() != null && !request.getFileIds().isEmpty());
        // 纯文本 Run 也可能携带他人 sessionId；归属必须在建立 SSE 与派发前收口，
        // 不能等到异步落账时才失败（否则会先返回 200 流并启动一条无效 Run）。
        conversationSessionAuthorizationService.requireRunStartAccess(request.getSessionId(), user);
        // 请求只携带 fileId；服务端在建立 SSE Run 前固定已授权、仍可用的有序文件快照。
        var selectedFiles = conversationFileService.resolveSelection(request.getSessionId(),
                request.getFileIds());
        SupersedeMode supersedeMode = resolveSupersedeMode(request.getSupersedesRunId(), request.getSupersedeMode());
        if (supersedeMode == SupersedeMode.EDIT && !StringUtils.hasText(request.getMessage())) {
            throw new SupersedeValidationException("SUPERSEDE_MESSAGE_REQUIRED", "编辑重跑必须提供新的消息");
        }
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
        RuntimeEventSseEmitterSubscription subscription =
                RuntimeEventSseEmitterSubscription.open(emitter, runtimeEventSessionRegistry, scope);
        AgentExecuteCommand command = AgentExecuteCommand.builder()
                .aiAgentId(request.getAiAgentId()).message(request.getMessage()).sessionId(request.getSessionId())
                .userId(user.getUserId())
                // D-026：仅透传旧客户端字段；case 层按服务端配置解析有效预算，客户端值只用于 warn。
                .maxStep(request.getMaxStep()).requestId(requestId).runId(runId).build();
        command.setSelectedFiles(selectedFiles);
        SupersedePreparation prepared = null;
        // 同会话的 run 启动 / supersede 串行化：避免两个请求同时看到同一尾部 Run。
        ReentrantLock sessionLock = runSessionMutex.lockFor(request.getSessionId());
        sessionLock.lock();
        try {
            if (supersedeMode != null) {
                prepared = runSupersessionService.prepare(command, request.getSupersedesRunId(), supersedeMode, user);
            }
            runtimeAgentExecutionService.dispatch(command);
        } catch (RuntimeException failure) {
            // 派发失败（含同会话并发 Run 的 409）不返回 SSE，先释放刚建立的订阅；
            // 已准备的新 Run 走补偿，旧 Run 不被半标记。
            subscription.detach();
            if (prepared != null) {
                runSupersessionService.compensateFailedStart(prepared.supersededRun().getRunId(),
                        prepared.newRun().getRunId());
            }
            throw failure;
        } finally {
            sessionLock.unlock();
        }
        // 只有派发成功后才发布 RUN_SUPERSEDED；payload.runId 指向被隐藏的旧 Run。
        runSupersessionService.publishPrepared(prepared);
        return emitter;
    }

    private SupersedeMode resolveSupersedeMode(String supersedesRunId, String rawMode) {
        boolean hasTarget = StringUtils.hasText(supersedesRunId);
        boolean hasMode = StringUtils.hasText(rawMode);
        if (!hasTarget && !hasMode) {
            return null;
        }
        if (!hasTarget) {
            throw new SupersedeValidationException("SUPERSEDE_TARGET_REQUIRED",
                    "替代模式必须同时提供 supersedesRunId");
        }
        if (!hasMode) {
            throw new SupersedeValidationException("SUPERSEDE_MODE_REQUIRED", "替代模式不能为空");
        }
        return SupersedeMode.parseRequestMode(rawMode);
    }

    /**
     * 回退到某轮：标记目标及其后所有仍可见 Run，不创建新 Run、不删除账本。
     * 跨用户/不存在统一 404；已归档会话只读 403；非终态/已替代 409。
     */
    @PostMapping("runs/{runId}/revert")
    public Response<RuntimeRunRevertResponseDTO> revertRun(@PathVariable("runId") String runId,
            @RequestBody(required = false) RunRevertRequest request) {
        AuthenticatedUser user = UserRequestContext.require();
        RunLedgerEntity run = runSupersessionService.requireVisibleRun(runId, user);
        conversationSessionAuthorizationService.requireRunStartAccess(run.getSessionId(), user);
        RunRevertResult result = runSupersessionService.revert(runId,
                request == null ? null : request.reason(), user);
        return Response.<RuntimeRunRevertResponseDTO>builder()
                .code("0000").info("已回退")
                .data(RuntimeRunRevertResponseDTO.builder()
                        .revertedRunIds(result.revertedRunIds()).count(result.count()).build())
                .build();
    }

    public record RunRevertRequest(String reason) { }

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
        RuntimeEventSseEmitterSubscription subscription =
                RuntimeEventSseEmitterSubscription.open(emitter, runtimeEventSessionRegistry, scope);
        boolean claimed = false;
        try {
            desktopControlApplicationService.claimResume(sessionId, record.getResumeRequestId());
            claimed = true;
            runtimeAgentExecutionService.dispatchResume(AgentExecuteCommand.builder()
                    .aiAgentId(record.getAgentId()).sessionId(sessionId).message("")
                    .userId(com.flocier.types.auth.UserRequestContext.requireUserId())
                    // 兼容旧接管记录；case 层优先恢复源 Run 落库的预算。
                    .maxStep(record.getMaxStep()).requestId(record.getResumeRequestId())
                    .runId(record.getResumeRunId()).resumeControlId(record.getControlId()).build());
        } catch (RuntimeException failure) {
            // 派发被拒（含会话门 409）时回滚认领并释放订阅，再由统一 JSON 出口返回错误；
            // 不能 complete 一条已经提交的 SSE，否则客户端只看到断流而拿不到 409 身份。
            if (claimed) rollbackDesktopResume(record.getControlId());
            subscription.detach();
            throw failure;
        }
        return emitter;
    }

    public record DesktopResumeRequest(String resumeRequestId) { }

    /** 查询某条 Run 的全部问题快照；回答状态以这里为准，不靠等待事件推断。 */
    @GetMapping("runs/{runId}/user-inputs")
    public Response<List<UserInputRequestDTO>> userInputs(@PathVariable("runId") String runId) {
        return Response.<List<UserInputRequestDTO>>builder().code("0000").info("查询成功")
                .data(userInputApplicationService.listByRun(runId)).build();
    }

    /**
     * 会话级待答问题：只返回 PENDING 且未过期的记录，按创建时间升序。
     * 新标签页/刷新后不知道 runId 时仍能发现 HITL 问题；跨用户/不存在统一 404。
     */
    @GetMapping("sessions/{sessionId}/user-inputs")
    public Response<List<UserInputRequestDTO>> sessionUserInputs(@PathVariable("sessionId") String sessionId) {
        return Response.<List<UserInputRequestDTO>>builder().code("0000").info("查询成功")
                .data(userInputApplicationService.listPendingBySession(sessionId)).build();
    }

    /** 回答只落状态并返回续跑标识；幂等重复回答返回同一 resumeRequestId。 */
    @PostMapping("sessions/{sessionId}/user-inputs/{requestId}/answer")
    public Response<UserInputAnswerResultDTO> answerUserInput(@PathVariable("sessionId") String sessionId,
            @PathVariable("requestId") String requestId,
            @RequestBody(required = false) UserInputAnswerRequest request) {
        UserInputAnswerResultDTO result = userInputApplicationService.answer(sessionId, requestId,
                new UserInputAnswerCommand(request == null ? null : request.optionId(),
                        request == null ? null : request.text(),
                        request == null ? null : request.answers()));
        return Response.<UserInputAnswerResultDTO>builder().code("0000").info("已回答").data(result).build();
    }

    /** 续跑启动新 Run；CAS 认领保证同一问题只有一条续跑。 */
    @PostMapping(value = "sessions/{sessionId}/user-inputs/resume", produces = "text/event-stream")
    public ResponseBodyEmitter resumeUserInput(@PathVariable("sessionId") String sessionId,
            @RequestBody UserInputResumeRequest request,
            HttpServletResponse response) throws Exception {
        conversationFileSessionService.requireForRun(sessionId, false);
        UserInputRequestRecord record = userInputApplicationService.requireResume(sessionId,
                request == null ? null : request.resumeRequestId());
        String agentId = request == null || !StringUtils.hasText(request.agentId())
                ? userInputApplicationService.resolveAgentId(record) : request.agentId();
        if (!StringUtils.hasText(agentId)) {
            throw new ConflictException("USER_INPUT_AGENT_UNAVAILABLE", "该问题所属 Agent 不可用");
        }
        try {
            runtimeAgentCatalog.requireAvailableAgent(agentId);
        } catch (BizException unavailable) {
            throw new ConflictException("USER_INPUT_AGENT_UNAVAILABLE", "该 Agent 当前不可用");
        }
        // 先完成只读校验，再 CAS 认领并建立 SSE，避免坏 agentId 消耗掉唯一一次续跑机会。
        String runId = UUID.randomUUID().toString();
        String requestId = record.getResumeRequestId();
        response.setContentType("text/event-stream");
        response.setCharacterEncoding("UTF-8");
        response.setHeader("Cache-Control", "no-cache");
        response.setHeader("Connection", "keep-alive");
        response.setHeader("X-Run-Id", runId);
        response.setHeader("X-Request-Id", requestId);
        ResponseBodyEmitter emitter = new ResponseBodyEmitter(0L);
        RuntimeEventScope scope = new RuntimeEventScope(sessionId, runId, requestId, agentId);
        RuntimeEventSseEmitterSubscription subscription =
                RuntimeEventSseEmitterSubscription.open(emitter, runtimeEventSessionRegistry, scope);
        boolean claimed = false;
        try {
            userInputApplicationService.claimResume(sessionId, requestId, runId);
            claimed = true;
            runtimeAgentExecutionService.dispatchResume(AgentExecuteCommand.builder()
                    .aiAgentId(agentId).sessionId(sessionId).message("")
                    .userId(com.flocier.types.auth.UserRequestContext.requireUserId())
                    .requestId(requestId).runId(runId)
                    .resumeUserInputId(record.getRequestId()).build());
        } catch (RuntimeException failure) {
            // 派发被拒（含会话门 409）时清空 resume_run_id 并释放订阅；
            // 状态保持 ANSWERED，用户可以重试，而不是被一次冲突永久卡死。
            if (claimed) rollbackUserInputResume(record.getRequestId(), runId);
            subscription.detach();
            throw failure;
        }
        return emitter;
    }

    private void rollbackDesktopResume(String controlId) {
        try {
            desktopControlApplicationService.rollbackResumeClaim(controlId);
        } catch (RuntimeException rollbackFailure) {
            log.warn("desktop resume claim rollback failed, controlId={}, errorType={}",
                    controlId, rollbackFailure.getClass().getSimpleName());
        }
    }

    private void rollbackUserInputResume(String requestId, String runId) {
        try {
            userInputApplicationService.releaseResumeClaim(requestId, runId);
        } catch (RuntimeException rollbackFailure) {
            log.warn("user input resume claim rollback failed, requestId={}, errorType={}",
                    requestId, rollbackFailure.getClass().getSimpleName());
        }
    }

    /** 旧客户端传 optionId/text；新客户端传 answers 一次回答全部题目。 */
    public record UserInputAnswerRequest(String optionId, String text, List<UserInputAnswer> answers) { }

    public record UserInputResumeRequest(String resumeRequestId, String agentId) { }

    /** HITL 关闭：三个接口统一 503，不写半截数据。 */
    @ExceptionHandler(UserInputFeatureUnavailableException.class)
    public ResponseEntity<Response<Void>> handleUserInputUnavailable(UserInputFeatureUnavailableException exception) {
        return featureUnavailable("用户提问功能尚未启用");
    }

    /** 过期/取消/已认领/并发 Run：409；只有 USER_INPUT_NOT_ANSWERABLE 使用新错误码。 */
    @ExceptionHandler(ConflictException.class)
    public ResponseEntity<Response<Void>> handleUserInputConflict(ConflictException exception) {
        ApiErrorCode errorCode = "USER_INPUT_NOT_ANSWERABLE".equals(exception.getCode())
                ? ApiErrorCode.USER_INPUT_NOT_ANSWERABLE : ApiErrorCode.CONFLICT;
        return ApiErrorResponses.entity(errorCode, exception.getCode(), exception.getSafeMessage(),
                ApiExceptionHandler.concurrentRunDetails(exception));
    }

    /** 三个字段都可选；至少一个由 case 层校验。 */
    public record SessionUpdateRequest(String title, Boolean pinned, Boolean archived) { }

    private <T> ResponseEntity<Response<T>> featureUnavailable() {
        return featureUnavailable("会话管理尚未启用");
    }

    private <T> ResponseEntity<Response<T>> featureUnavailable(String message) {
        return ApiErrorResponses.entity(ApiErrorCode.FEATURE_UNAVAILABLE, "503", message);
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
