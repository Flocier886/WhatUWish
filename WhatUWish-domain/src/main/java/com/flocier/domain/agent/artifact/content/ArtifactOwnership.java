package com.flocier.domain.agent.artifact.content;

import com.flocier.domain.agent.file.ConversationFileRepository;
import com.flocier.domain.agent.file.ConversationFileSession;
import com.flocier.domain.agent.ledger.adapter.repository.IRunLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.ISessionLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import org.apache.commons.lang3.StringUtils;

/**
 * Artifact 归属解析的唯一实现，供内容访问、产物库详情/删除与内存列表复用。
 *
 * <p>归属由 run → session 推导：Run 优先，会话兜底；两者都空表示升级前的历史数据。
 * 图片工作台产物没有 Run，Artifact 自身登记的 sessionId 就是归属来源；只建了文件会话、
 * 尚未产生 Run 的会话再由文件会话归属兜底。</p>
 */
public final class ArtifactOwnership {

    private ArtifactOwnership() {
    }

    public static String ownerUserId(ArtifactLedgerEntity artifact, IRunLedgerRepository runs,
                                     ISessionLedgerRepository sessions, ConversationFileRepository files) {
        if (artifact == null) {
            return null;
        }
        RunLedgerEntity run = runs == null || StringUtils.isBlank(artifact.getRunId())
                ? null : runs.findByRunId(artifact.getRunId()).orElse(null);
        if (run != null) {
            // Run 存在时只认 Run 及其会话，避免用不一致的 Artifact 会话放宽归属。
            if (StringUtils.isNotBlank(run.getUserId())) {
                return run.getUserId();
            }
            return ownerOfSession(run.getSessionId(), sessions, files);
        }
        return ownerOfSession(artifact.getSessionId(), sessions, files);
    }

    /** 会话归属先取会话账本，再取文件会话；后者覆盖先上传文件、后启动 Run 的场景。 */
    public static String ownerOfSession(String sessionId, ISessionLedgerRepository sessions,
                                        ConversationFileRepository files) {
        if (StringUtils.isBlank(sessionId)) {
            return null;
        }
        String ledgerOwner = sessions == null ? null : sessions.findBySessionId(sessionId)
                .map(SessionLedgerEntity::getUserId)
                .orElse(null);
        if (StringUtils.isNotBlank(ledgerOwner)) {
            return ledgerOwner;
        }
        return files == null ? null : files.findSession(sessionId)
                .map(ConversationFileSession::userId)
                .orElse(null);
    }

    /** 已删除会话下的产物不再可读；会话来源优先 Run，工作台产物用 Artifact 登记的会话。 */
    public static boolean sessionDeleted(ArtifactLedgerEntity artifact, IRunLedgerRepository runs,
                                         ISessionLedgerRepository sessions, boolean lifecycleEnabled) {
        if (!lifecycleEnabled || artifact == null || sessions == null) {
            return false;
        }
        String sessionId = runs == null || StringUtils.isBlank(artifact.getRunId())
                ? artifact.getSessionId()
                : runs.findByRunId(artifact.getRunId())
                        .map(RunLedgerEntity::getSessionId)
                        .filter(StringUtils::isNotBlank)
                        .orElse(artifact.getSessionId());
        if (StringUtils.isBlank(sessionId)) {
            return false;
        }
        return sessions.findLifecycleBySessionId(sessionId)
                .map(session -> session.getDeletedAt() != null)
                .orElse(false);
    }
}
