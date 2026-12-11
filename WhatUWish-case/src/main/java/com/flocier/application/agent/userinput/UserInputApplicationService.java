package com.flocier.application.agent.userinput;

import com.flocier.domain.agent.file.ConversationFileRepository;
import com.flocier.domain.agent.file.ConversationFileSession;
import com.flocier.domain.agent.ledger.adapter.repository.IRunLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.ISessionLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import com.flocier.domain.agent.runtime.userinput.UserInputAnswers;
import com.flocier.domain.agent.runtime.userinput.UserInputOptions;
import com.flocier.domain.agent.runtime.userinput.UserInputQuestions;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRecord;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRepository;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestStatuses;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import com.flocier.types.exception.BadRequestException;
import com.flocier.types.exception.ConflictException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * HITL 用户输入的应用边界：查询、回答与续跑认领。
 *
 * <p>回答只落状态；续跑才启动 Run。跨用户、已删除会话与不存在统一 404；
 * 过期/取消/已认领按 409 收敛，绝不静默成功。</p>
 */
@Service
public class UserInputApplicationService {
    private static final int MAX_ANSWER_TEXT = 10_000;

    private final UserInputRequestRepository repository;
    private final IRunLedgerRepository runLedgerRepository;
    private final ISessionLedgerRepository sessionLedgerRepository;
    private final boolean enabled;

    /**
     * 首次 Run 尚未写 session_ledger 时，会话归属以文件会话记录为准。
     * 手工构造（单测）时缺省为 null，此时只认 session_ledger。
     */
    @Autowired(required = false)
    private ConversationFileRepository fileSessionRepository;

    public UserInputApplicationService(UserInputRequestRepository repository,
                                       IRunLedgerRepository runLedgerRepository,
                                       ISessionLedgerRepository sessionLedgerRepository,
                                       @Value("${hitl.enabled:false}") boolean enabled) {
        this.repository = repository;
        this.runLedgerRepository = runLedgerRepository;
        this.sessionLedgerRepository = sessionLedgerRepository;
        this.enabled = enabled;
    }

    public boolean isEnabled() { return enabled; }

    public List<UserInputRequestDTO> listByRun(String runId) {
        requireEnabled();
        AuthenticatedUser viewer = UserRequestContext.require();
        requireOwnedRun(runId, viewer);
        return repository.listByRunId(runId).stream()
                .peek(this::expireIfNeeded)
                .map(this::toDto)
                .toList();
    }

    /**
     * 会话级待答问题：新标签页/刷新后不知道 runId 时仍能发现仍在等待回答的问题。
     *
     * <p>只读；跨用户、已删除与未知会话统一 404。仓储层已按 PENDING + 未过期过滤，
     * 服务层再做一次防御性过滤，保证过期记录不会到达前端。</p>
     */
    public List<UserInputRequestDTO> listPendingBySession(String sessionId) {
        requireEnabled();
        AuthenticatedUser viewer = UserRequestContext.require();
        requireVisibleSession(sessionId, viewer);
        Instant now = Instant.now();
        return repository.listPendingBySessionId(sessionId).stream()
                .filter(record -> UserInputRequestStatuses.PENDING.equals(record.getStatus()))
                // expiresAt 为 NULL 表示不过期；过期只按非空且不晚于 now 判定。
                .filter(record -> record.getExpiresAt() == null || record.getExpiresAt().isAfter(now))
                .map(this::toDto)
                .toList();
    }

    public UserInputAnswerResultDTO answer(String sessionId, String requestId, UserInputAnswerCommand command) {
        requireEnabled();
        requireActiveSession(sessionId);
        AuthenticatedUser viewer = UserRequestContext.require();
        UserInputRequestRecord record = requireVisibleRecord(requestId, sessionId, viewer);
        expireIfNeeded(record);
        if (UserInputRequestStatuses.ANSWERED.equals(record.getStatus())) {
            return new UserInputAnswerResultDTO(record.getRequestId(), record.getStatus(),
                    record.getResumeRequestId());
        }
        if (!UserInputRequestStatuses.PENDING.equals(record.getStatus())) {
            throw notAnswerable();
        }

        List<Map<String, Object>> questions = UserInputQuestions.resolve(record);
        String resumeRequestId = "resume_" + UUID.randomUUID().toString().replace("-", "");

        // 新 answers 形态：全量校验通过后只做一次 CAS，任何一个问题不合法都整体拒绝。
        if (command != null && command.answers() != null) {
            UserInputAnswers.Validation validation = UserInputAnswers.validate(questions, command.answers());
            if (!validation.valid()) {
                throw new BadRequestException(validation.errorCode(), validation.errorMessage());
            }
            return submitAnswer(record, resumeRequestId,
                    UserInputAnswers.legacyOptionId(validation.answers()),
                    UserInputAnswers.legacyText(validation.answers()),
                    UserInputAnswers.toJson(validation.answers()));
        }

        // 旧 {optionId,text} 只对单题记录有效；多题必须提交完整 answers。
        if (questions.size() > 1) {
            throw new BadRequestException("USER_INPUT_ANSWERS_REQUIRED", "该问题包含多个子问题，请提交完整回答");
        }
        List<Map<String, Object>> options = questions.isEmpty()
                ? UserInputOptions.parse(record.getOptionsJson())
                : UserInputQuestions.options(questions.get(0));
        boolean allowFreeText = questions.isEmpty()
                ? Boolean.TRUE.equals(record.getAllowFreeText())
                : UserInputQuestions.allowOther(questions.get(0));
        String optionId = trimToNull(command == null ? null : command.optionId());
        String text = normalizeAnswerText(command == null ? null : command.text());
        boolean optionExists = optionId != null && options.stream()
                .anyMatch(option -> optionId.equals(String.valueOf(option.get("id"))));
        if (optionId != null && !optionExists) {
            throw new BadRequestException("USER_INPUT_OPTION_INVALID", "所选选项不存在，请刷新后重试");
        }
        boolean freeTextAllowed = allowFreeText && text != null;
        if (!optionExists && !freeTextAllowed) {
            throw new BadRequestException("USER_INPUT_ANSWER_MISSING", "请选择选项或输入回答内容");
        }

        return submitAnswer(record, resumeRequestId, optionExists ? optionId : null, text, null);
    }

    /** 单条 CAS；并发回答或恰好过期时以最新状态为准，已答返回同一续跑标识，其余显式 409。 */
    private UserInputAnswerResultDTO submitAnswer(UserInputRequestRecord record, String resumeRequestId,
                                                  String answerOptionId, String answerText, String answersJson) {
        boolean answered = repository.casAnswerPending(record.getRequestId(), answerOptionId, answerText,
                answersJson, resumeRequestId, Instant.now());
        if (!answered) {
            UserInputRequestRecord latest = repository.findByRequestId(record.getRequestId()).orElse(null);
            if (latest != null && UserInputRequestStatuses.ANSWERED.equals(latest.getStatus())) {
                return new UserInputAnswerResultDTO(latest.getRequestId(), latest.getStatus(),
                        latest.getResumeRequestId());
            }
            throw notAnswerable();
        }
        return new UserInputAnswerResultDTO(record.getRequestId(), UserInputRequestStatuses.ANSWERED,
                resumeRequestId);
    }

    /** 续跑前的只读校验：归属、会话、状态与是否已认领。 */
    public UserInputRequestRecord requireResume(String sessionId, String resumeRequestId) {
        requireEnabled();
        requireActiveSession(sessionId);
        if (!StringUtils.hasText(resumeRequestId)) throw notFound();
        AuthenticatedUser viewer = UserRequestContext.require();
        UserInputRequestRecord record = repository.findByResumeRequestId(resumeRequestId).orElseThrow(this::notFound);
        if (!sessionId.equals(record.getSessionId())) throw notFound();
        requireVisible(viewer, record);
        expireIfNeeded(record);
        if (!UserInputRequestStatuses.ANSWERED.equals(record.getStatus())) {
            throw new ConflictException("USER_INPUT_NOT_ANSWERABLE", "该问题尚未回答或已结束，无法续跑");
        }
        if (record.getResumeRunId() != null) {
            throw alreadyResumed();
        }
        return record;
    }

    /** CAS 认领：第二个并发续跑必须 409，不能启动第二条 Run。 */
    public void claimResume(String sessionId, String resumeRequestId, String resumeRunId) {
        UserInputRequestRecord record = requireResume(sessionId, resumeRequestId);
        if (!repository.casClaimResume(record.getRequestId(), resumeRunId)) throw alreadyResumed();
    }

    /**
     * 派发被拒时回滚认领：只清空本次 runId，状态保持 ANSWERED。
     *
     * <p>不重新做归属/开关校验，避免在原始 409 之后因环境变化再次抛错而掩盖真实原因；
     * 调用方已通过 {@link #requireResume} 与 CAS 认领完成授权。</p>
     */
    public boolean releaseResumeClaim(String requestId, String resumeRunId) {
        if (!StringUtils.hasText(requestId) || !StringUtils.hasText(resumeRunId)) return false;
        return repository.casReleaseResumeClaim(requestId, resumeRunId);
    }

    /** 默认取源 Run 的 agent；目录校验由控制器完成，不静默换 Agent。 */
    public String resolveAgentId(UserInputRequestRecord record) {
        return runLedgerRepository.findByRunId(record.getRunId())
                .map(RunLedgerEntity::getAgentId).orElse(null);
    }

    private UserInputRequestRecord requireVisibleRecord(String requestId, String sessionId, AuthenticatedUser viewer) {
        if (!StringUtils.hasText(requestId)) throw notFound();
        UserInputRequestRecord record = repository.findByRequestId(requestId).orElseThrow(this::notFound);
        if (sessionId == null || !sessionId.equals(record.getSessionId())) throw notFound();
        requireVisible(viewer, record);
        return record;
    }

    private void requireVisible(AuthenticatedUser viewer, UserInputRequestRecord record) {
        // 空归属是升级前历史数据；与跨用户一致按不存在处理，管理员也不例外。
        if (!StringUtils.hasText(record.getUserId()) || !record.getUserId().equals(viewer.getUserId())) {
            throw notFound();
        }
    }

    /** 已删除会话按不存在处理；会话尚未接入生命周期表时放行。 */
    private void requireActiveSession(String sessionId) {
        if (!StringUtils.hasText(sessionId)) throw notFound();
        SessionLedgerEntity session = sessionLedgerRepository.findBySessionId(sessionId).orElse(null);
        if (session != null && session.getDeletedAt() != null) throw notFound();
    }

    /**
     * 会话级读取授权：会话账本优先；首次 Run 尚未落账时退回文件会话。
     * 空归属为升级前历史数据，与跨用户一致按不存在处理。
     */
    private void requireVisibleSession(String sessionId, AuthenticatedUser viewer) {
        if (!StringUtils.hasText(sessionId)) throw sessionNotFound();
        SessionLedgerEntity session = sessionLedgerRepository.findBySessionId(sessionId).orElse(null);
        if (session != null) {
            if (session.getDeletedAt() != null) throw sessionNotFound();
            if (!StringUtils.hasText(session.getUserId()) || !session.getUserId().equals(viewer.getUserId())) {
                throw sessionNotFound();
            }
            return;
        }
        ConversationFileSession fileSession = fileSessionRepository == null ? null
                : fileSessionRepository.findSession(sessionId).orElse(null);
        if (fileSession != null && fileSession.deletedAt() == null
                && StringUtils.hasText(fileSession.userId())
                && fileSession.userId().equals(viewer.getUserId())) {
            return;
        }
        throw sessionNotFound();
    }

    private void requireOwnedRun(String runId, AuthenticatedUser viewer) {
        if (!StringUtils.hasText(runId)) throw notFound();
        RunLedgerEntity run = runLedgerRepository.findByRunId(runId).orElseThrow(this::notFound);
        SessionLedgerEntity session = StringUtils.hasText(run.getSessionId())
                ? sessionLedgerRepository.findBySessionId(run.getSessionId()).orElse(null)
                : null;
        if (session != null && session.getDeletedAt() != null) throw notFound();
        String owner = StringUtils.hasText(run.getUserId()) ? run.getUserId()
                : session == null ? null : session.getUserId();
        if (!StringUtils.hasText(owner) || !owner.equals(viewer.getUserId())) throw notFound();
    }

    private void expireIfNeeded(UserInputRequestRecord record) {
        if (UserInputRequestStatuses.PENDING.equals(record.getStatus()) && record.getExpiresAt() != null
                && !record.getExpiresAt().isAfter(Instant.now()) && repository.casExpire(record.getRequestId())) {
            record.setStatus(UserInputRequestStatuses.EXPIRED);
        }
    }

    private UserInputRequestDTO toDto(UserInputRequestRecord record) {
        return new UserInputRequestDTO(record.getRequestId(), record.getRunId(), record.getSessionId(),
                record.getKind(), record.getQuestion(), UserInputOptions.parse(record.getOptionsJson()),
                Boolean.TRUE.equals(record.getAllowFreeText()), record.getStatus(), record.getAnswerOptionId(),
                record.getAnswerText(), record.getExpiresAt(), record.getCreatedAt(), record.getAnsweredAt(),
                record.getResumeRequestId(), record.getResumeRunId(),
                UserInputQuestions.resolve(record), UserInputAnswers.parse(record.getAnswersJson()));
    }

    private String normalizeAnswerText(String raw) {
        if (raw == null) return null;
        StringBuilder cleaned = new StringBuilder(raw.length());
        for (int i = 0; i < raw.length(); i++) {
            char value = raw.charAt(i);
            if (value == '\n' || value == '\t') cleaned.append(value);
            else if (value >= 0x20 && value != 0x7f) cleaned.append(value);
        }
        String text = cleaned.toString().trim();
        if (text.isEmpty()) return null;
        if (text.length() > MAX_ANSWER_TEXT) {
            throw new BadRequestException("USER_INPUT_ANSWER_TOO_LONG", "回答内容过长，请缩短后重试");
        }
        return text;
    }

    private String trimToNull(String value) {
        if (value == null) return null;
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private void requireEnabled() {
        if (!enabled) throw new UserInputFeatureUnavailableException();
    }

    private ResourceAccessDeniedException notFound() {
        return new ResourceAccessDeniedException("RESOURCE_NOT_FOUND", "问题不存在或已被删除");
    }

    private ResourceAccessDeniedException sessionNotFound() {
        return new ResourceAccessDeniedException("RESOURCE_NOT_FOUND", "会话不存在或已被删除");
    }

    private ConflictException notAnswerable() {
        return new ConflictException("USER_INPUT_NOT_ANSWERABLE", "该问题已过期或已取消，无法回答");
    }

    private ConflictException alreadyResumed() {
        return new ConflictException("USER_INPUT_ALREADY_RESUMED", "该问题已经发起续跑");
    }
}
