package com.flocier.infrastructure.persistent.memory;

import com.flocier.domain.agent.runtime.llm.message.LlmMessage;
import com.flocier.domain.agent.runtime.memory.SessionWorkingMemoryRepository;
import com.flocier.domain.agent.runtime.memory.WorkingMemoryCompactionEvent;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Repository;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** 与 ledger.persistence=memory 配套的工作记忆实现，供无需 MySQL 的运行和定向测试使用。 */
@Repository
@ConditionalOnProperty(prefix = "ledger.persistence", name = "type", havingValue = "memory", matchIfMissing = true)
public class InMemorySessionWorkingMemoryRepository implements SessionWorkingMemoryRepository {
    private final Map<String, List<MemoryTurn>> turns = new HashMap<>();
    private final Set<String> requests = new HashSet<>();
    private final List<WorkingMemoryCompactionEvent> events = new ArrayList<>();

    /** 保持与 MySQL 适配器一致的 READY 与当前请求过滤语义。 */
    @Override
    public synchronized List<LlmMessage> loadReadyMessages(String sessionId, String currentRequestId) {
        List<LlmMessage> result = new ArrayList<>();
        for (MemoryTurn turn : turns.getOrDefault(sessionId, List.of())) {
            if (turn.ready && !turn.requestId.equals(currentRequestId)) result.addAll(turn.messages);
        }
        return result;
    }

    /** 以请求标识去重后追加成功轮次。 */
    @Override
    public synchronized boolean persistTurn(String sessionId, String requestId, String runId, List<LlmMessage> messages) {
        if (invalid(sessionId, requestId, messages) || !requests.add(requestId)) return false;
        turns.computeIfAbsent(sessionId, ignored -> new ArrayList<>())
                .add(new MemoryTurn(requestId, new ArrayList<>(messages), true));
        return true;
    }

    /** 旧轮次保留在内存中，但不再作为 READY 注入。 */
    @Override
    public synchronized boolean replaceReadyProjection(String sessionId, String compactRequestId, List<LlmMessage> messages) {
        if (invalid(sessionId, compactRequestId, messages) || !requests.add(compactRequestId)) return false;
        List<MemoryTurn> sessionTurns = turns.computeIfAbsent(sessionId, ignored -> new ArrayList<>());
        sessionTurns.forEach(turn -> turn.ready = false);
        sessionTurns.add(new MemoryTurn(compactRequestId, new ArrayList<>(messages), true));
        return true;
    }

    @Override
    public synchronized void recordCompaction(WorkingMemoryCompactionEvent event) {
        events.add(event);
    }

    private boolean invalid(String sessionId, String requestId, List<LlmMessage> messages) {
        return sessionId == null || sessionId.isBlank() || requestId == null || requestId.isBlank()
                || messages == null || messages.isEmpty();
    }

    private static class MemoryTurn {
        final String requestId;
        final List<LlmMessage> messages;
        boolean ready;

        MemoryTurn(String requestId, List<LlmMessage> messages, boolean ready) {
            this.requestId = requestId;
            this.messages = messages;
            this.ready = ready;
        }
    }
}
