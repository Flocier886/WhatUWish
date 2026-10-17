package com.flocier.infrastructure.adapter.repository;

import com.flocier.domain.agent.runtime.llm.message.LlmMessage;
import com.flocier.domain.agent.runtime.memory.SessionWorkingMemoryRepository;
import com.flocier.domain.agent.runtime.memory.WorkingMemoryCompactionEvent;
import com.flocier.domain.agent.runtime.memory.WorkingMemoryMessage;
import com.flocier.domain.agent.runtime.memory.WorkingMemoryProjector;
import com.flocier.domain.agent.runtime.memory.WorkingMemoryTurn;
import com.flocier.infrastructure.dao.IWorkingMemoryCompactionDao;
import com.flocier.infrastructure.dao.IWorkingMemoryMessageDao;
import com.flocier.infrastructure.dao.IWorkingMemoryTurnDao;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

/** MySQL 工作记忆适配器；轮次追加及 READY 投影替换分别在单个本地事务中完成。 */
@Repository
@RequiredArgsConstructor
@ConditionalOnProperty(prefix = "ledger.persistence", name = "type", havingValue = "mysql")
public class MysqlSessionWorkingMemoryRepository implements SessionWorkingMemoryRepository {
    private final IWorkingMemoryTurnDao turnDao;
    private final IWorkingMemoryMessageDao messageDao;
    private final IWorkingMemoryCompactionDao compactionDao;
    private final WorkingMemoryProjector projector;

    /** 按轮次顺序恢复 READY 消息，跳过当前请求已存在的轮次。 */
    @Override
    public List<LlmMessage> loadReadyMessages(String sessionId, String currentRequestId) {
        if (sessionId == null || sessionId.isBlank()) return List.of();
        List<WorkingMemoryTurn> turns = turnDao.selectReady(sessionId).stream()
                .filter(turn -> !turn.getRequestId().equals(currentRequestId)).toList();
        if (turns.isEmpty()) return List.of();
        List<WorkingMemoryMessage> rows = messageDao.selectByTurnIds(turns.stream().map(WorkingMemoryTurn::getId).toList());
        Map<Long, List<WorkingMemoryMessage>> byTurn = rows.stream()
                .collect(Collectors.groupingBy(WorkingMemoryMessage::getTurnId));
        List<LlmMessage> messages = new ArrayList<>();
        for (WorkingMemoryTurn turn : turns) {
            messages.addAll(projector.hydrate(byTurn.getOrDefault(turn.getId(), List.of())));
        }
        return messages;
    }

    /** 正常轮次只追加新增消息；requestId 已存在时返回 false。 */
    @Override
    @Transactional
    public boolean persistTurn(String sessionId, String requestId, String runId, List<LlmMessage> messages) {
        if (invalid(sessionId, requestId, messages) || turnDao.selectByRequestId(requestId) != null) return false;
        insertTurn(sessionId, requestId, runId, "react", messages);
        return true;
    }

    /** 同一事务内先失效旧 READY，再写入完整压缩投影及其消息。 */
    @Override
    @Transactional
    public boolean replaceReadyProjection(String sessionId, String compactRequestId, List<LlmMessage> messages) {
        if (invalid(sessionId, compactRequestId, messages) || turnDao.selectByRequestId(compactRequestId) != null) return false;
        turnDao.invalidateReady(sessionId);
        insertTurn(sessionId, compactRequestId, null, "compaction", messages);
        return true;
    }

    @Override
    public void recordCompaction(WorkingMemoryCompactionEvent event) {
        compactionDao.insert(event);
    }

    /** 统一写入轮次元数据与有序消息；由调用方的事务保证整体提交。 */
    private void insertTurn(String sessionId, String requestId, String runId, String entryAgent,
                            List<LlmMessage> messages) {
        List<WorkingMemoryMessage> rows = projector.project(messages, sessionId, requestId, runId);
        if (rows.isEmpty()) return;
        WorkingMemoryTurn turn = new WorkingMemoryTurn();
        turn.setSessionId(sessionId);
        turn.setRequestId(requestId);
        turn.setRunId(runId);
        Integer maxSeq = turnDao.selectMaxSeq(sessionId);
        turn.setTurnSeq((maxSeq == null ? 0 : maxSeq) + 1);
        turn.setEntryAgent(entryAgent);
        turn.setStatus(WorkingMemoryTurn.READY);
        turn.setMessageCount(rows.size());
        turn.setTokenEstimate(messages.stream().mapToInt(m -> m.getContent() == null ? 0 : m.getContent().length() / 4 + 1).sum());
        turn.setStartedAt(LocalDateTime.now());
        turn.setFinishedAt(turn.getStartedAt());
        turnDao.insert(turn);
        for (WorkingMemoryMessage row : rows) {
            row.setTurnId(turn.getId());
            messageDao.insert(row);
        }
    }

    private boolean invalid(String sessionId, String requestId, List<LlmMessage> messages) {
        return sessionId == null || sessionId.isBlank() || requestId == null || requestId.isBlank()
                || messages == null || messages.isEmpty();
    }
}
