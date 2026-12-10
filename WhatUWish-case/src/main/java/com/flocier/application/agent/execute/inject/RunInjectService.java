package com.flocier.application.agent.execute.inject;

import com.flocier.application.agent.execute.cancel.RunCancellationRegistry;
import com.flocier.application.agent.runtimeevent.history.RuntimeHistoryQueryService;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeRunReplayDTO;
import com.flocier.domain.agent.runtime.agent.inject.RunInjectRegistry;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import com.flocier.types.exception.BadRequestException;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.util.Locale;

/**
 * 运行中指导（mid-run inject）的应用边界。
 *
 * <p>归属与存在性统一复用 {@link RuntimeHistoryQueryService#findRun(String)}：跨用户与不存在的
 * Run 一律 404，不泄露存在性。只有 RUNNING、worker 在本进程且未取消的 Run 才入队；
 * 入队后由 ReAct 在下一个 step 调用模型前 drain。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class RunInjectService {

    static final int MAX_GUIDANCE_LENGTH = 8000;
    static final String EMPTY_TEXT_CODE = "RUN_INJECT_TEXT_EMPTY";
    static final String TOO_LONG_TEXT_CODE = "RUN_INJECT_TEXT_TOO_LONG";

    private static final String STATUS_RUNNING = "RUNNING";
    private static final String STATUS_WAITING_USER_INPUT = "WAITING_USER_INPUT";
    private static final String NEW_RUN_MESSAGE = "当前运行已结束，请作为新消息发送";
    private static final String CANCELLING_MESSAGE = "正在停止，未加入指导";
    private static final String WAITING_MESSAGE = "当前运行正在等待你的回答，请先回答或作为新消息继续";

    private final RuntimeHistoryQueryService runtimeHistoryQueryService;
    private final RunCancellationRegistry runCancellationRegistry;
    private final RunInjectRegistry runInjectRegistry;

    public RunInjectResultDTO inject(String runId, String rawText) {
        // 先做归属校验：未知/他人的 Run 与校验错误同现时优先 404，不泄露资源存在性。
        RuntimeRunReplayDTO run = runtimeHistoryQueryService.findRun(runId)
                .orElseThrow(() -> new ResourceAccessDeniedException(
                        "RESOURCE_NOT_FOUND", "运行不存在或已被删除"));
        String text = normalizeText(rawText);
        String status = normalizeStatus(run.getStatus());

        // HITL 等待是暂停终态，必须走回答/续跑，不能混用 inject。
        if (STATUS_WAITING_USER_INPUT.equals(status)) {
            return RunInjectResultDTO.rejected(RunInjectMode.WAITING_USER_INPUT, runId, WAITING_MESSAGE);
        }
        if (runCancellationRegistry.isCancelling(runId)) {
            return RunInjectResultDTO.rejected(RunInjectMode.CANCELLING, runId, CANCELLING_MESSAGE);
        }
        if (!STATUS_RUNNING.equals(status) || runCancellationRegistry.find(runId).isEmpty()) {
            return RunInjectResultDTO.rejected(RunInjectMode.NEW_RUN, runId, NEW_RUN_MESSAGE);
        }

        runInjectRegistry.offer(runId, text);
        // worker 可能在查状态与入队之间结束；再查一次避免为已结束 Run 留下永不 drain 的队列。
        if (runCancellationRegistry.find(runId).isEmpty()) {
            runInjectRegistry.remove(runId);
            return RunInjectResultDTO.rejected(RunInjectMode.NEW_RUN, runId, NEW_RUN_MESSAGE);
        }
        log.info("mid-run inject queued, runId={}, length={}", runId, text.length());
        return RunInjectResultDTO.queued(runId);
    }

    /** trim 后 1–8000 字符；超长不静默截断。 */
    private String normalizeText(String raw) {
        String text = raw == null ? "" : raw.trim();
        if (text.isEmpty()) {
            throw new BadRequestException(EMPTY_TEXT_CODE, "指导内容不能为空");
        }
        if (text.length() > MAX_GUIDANCE_LENGTH) {
            throw new BadRequestException(TOO_LONG_TEXT_CODE, "指导内容不能超过 8000 个字符");
        }
        return text;
    }

    private String normalizeStatus(String status) {
        return status == null ? "" : status.trim().toUpperCase(Locale.ROOT);
    }
}
