package com.flocier.domain.agent.runtime.userinput;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

/** HITL 用户输入请求的持久化边界；状态迁移全部用 CAS，重复点击不产生第二条续跑。 */
public interface UserInputRequestRepository {
    void insert(UserInputRequestRecord record);
    Optional<UserInputRequestRecord> findByRequestId(String requestId);
    Optional<UserInputRequestRecord> findByResumeRequestId(String resumeRequestId);
    List<UserInputRequestRecord> listByRunId(String runId);

    /**
     * 会话级待答问题：只返回 PENDING 且尚未过期的记录，按创建时间升序（先问先答）。
     *
     * <p>新标签页/刷新后可能不知道 runId，前端凭会话即可发现仍在等待回答的问题。</p>
     */
    List<UserInputRequestRecord> listPendingBySessionId(String sessionId);

    /** PENDING 且未过期时写入回答并生成续跑请求标识；answersJson 为空时保持旧单题语义。 */
    boolean casAnswerPending(String requestId, String answerOptionId, String answerText, String answersJson,
                             String resumeRequestId, Instant answeredAt);

    /**
     * 认领续跑：只允许 ANSWERED 且尚未写入 resume_run_id 的请求成功，
     * 以此保证同一请求只有一条续跑 Run。
     */
    boolean casClaimResume(String requestId, String resumeRunId);

    /**
     * 派发被拒时释放续跑认领：只清空本次写入的 {@code resume_run_id}，
     * 状态保持 ANSWERED，使同一问题可以再次续跑。
     */
    boolean casReleaseResumeClaim(String requestId, String resumeRunId);

    /** PENDING 且已到期时置为 EXPIRED。 */
    boolean casExpire(String requestId);

    /** 取消该 Run 下尚未续跑的 PENDING/ANSWERED 请求。 */
    boolean casCancelByRunId(String runId);
}
