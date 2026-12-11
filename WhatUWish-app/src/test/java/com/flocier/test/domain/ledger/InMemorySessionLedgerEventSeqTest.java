package com.flocier.test.domain.ledger;

import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemorySessionLedgerRepository;
import org.junit.Test;

import static org.junit.Assert.assertEquals;

/** in-memory 仓储与 MySQL GREATEST 语义对齐：高水位只增不减，全字段更新不得覆盖。 */
public class InMemorySessionLedgerEventSeqTest {

    @Test
    public void bumpUsesGreatestAndUpdatePreservesWatermark() {
        InMemorySessionLedgerRepository repository = new InMemorySessionLedgerRepository();
        repository.save(SessionLedgerEntity.builder().sessionId("sess").eventSeq(5L).build());

        assertEquals(5L, repository.findEventSeq("sess"));

        repository.bumpEventSeq("sess", 3L);
        assertEquals("较小的 seq 不得回退高水位", 5L, repository.findEventSeq("sess"));

        repository.bumpEventSeq("sess", 9L);
        assertEquals(9L, repository.findEventSeq("sess"));

        repository.update(SessionLedgerEntity.builder().sessionId("sess").eventSeq(null).build());
        assertEquals("全字段更新不得把水位覆盖成 null", 9L, repository.findEventSeq("sess"));
    }

    @Test
    public void unknownSessionAndBlankInputReturnZero() {
        InMemorySessionLedgerRepository repository = new InMemorySessionLedgerRepository();

        assertEquals(0L, repository.findEventSeq("missing"));
        repository.bumpEventSeq("missing", 9L);
        assertEquals("不存在会话时不创建半截记录", 0L, repository.findEventSeq("missing"));
        repository.bumpEventSeq(" ", 9L);
        repository.bumpEventSeq("sess", 0L);
        assertEquals(0L, repository.findEventSeq("sess"));
    }
}
