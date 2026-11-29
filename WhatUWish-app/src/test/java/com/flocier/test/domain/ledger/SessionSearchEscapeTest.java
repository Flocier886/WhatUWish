package com.flocier.test.domain.ledger;

import com.flocier.infrastructure.adapter.repository.mysql.SessionLedgerRepository;
import com.flocier.infrastructure.dao.ISessionLedgerDao;
import org.junit.Before;
import org.junit.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.Instant;
import java.util.List;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** MySQL 适配器负责 LIKE 转义；内存实现拿到原始关键词，保持两端搜索语义一致。 */
public class SessionSearchEscapeTest {

    private ISessionLedgerDao dao;
    private SessionLedgerRepository repository;

    @Before
    public void setUp() {
        dao = mock(ISessionLedgerDao.class);
        repository = new SessionLedgerRepository();
        ReflectionTestUtils.setField(repository, "sessionLedgerDao", dao);
        when(dao.querySessionsV2ByUser(org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.any(),
                org.mockito.ArgumentMatchers.anyBoolean(), org.mockito.ArgumentMatchers.any(),
                org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.any(),
                org.mockito.ArgumentMatchers.any())).thenReturn(List.of());
        when(dao.queryLegacySessionsV2(org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.anyBoolean(),
                org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.any(),
                org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.any())).thenReturn(List.of());
    }

    @Test
    public void percentAndUnderscoreAreEscapedBeforeReachingMybatis() {
        repository.findSessionsByUser("user-1", "50%_off", false, null, null, null, 10);

        verify(dao).querySessionsV2ByUser("user-1", "50\\%\\_off", false, null, null, null, 10);
    }

    @Test
    public void backslashIsEscapedFirstAndLegacyQueryUsesSameRule() {
        repository.findLegacySessions("a\\b%", true, Instant.EPOCH, false, "s-1", 5);

        verify(dao).queryLegacySessionsV2("a\\\\b\\%", true,
                java.time.LocalDateTime.ofInstant(Instant.EPOCH, java.time.ZoneId.systemDefault()), false, "s-1", 5);
    }

    @Test
    public void nullSearchStaysNull() {
        repository.findSessionsByUser("user-1", null, false, null, null, null, 10);

        verify(dao).querySessionsV2ByUser("user-1", null, false, null, null, null, 10);
    }
}
