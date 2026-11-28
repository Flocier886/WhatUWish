package com.flocier.test.domain.memory;

import com.flocier.domain.agent.runtime.memory.model.LedgerMemoryBuildCommandEntity;
import com.flocier.domain.agent.runtime.memory.model.SessionMemoryView;
import com.flocier.domain.agent.runtime.memory.LedgerMemoryExtractor;
import com.flocier.domain.agent.runtime.memory.MemoryFacade;
import com.flocier.domain.agent.runtime.memory.injection.MemoryInjectionBudgetPolicy;
import org.junit.Assert;
import org.junit.Test;
import org.mockito.ArgumentMatchers;
import org.mockito.Mockito;

public class MemoryFacadeTest {

    @Test
    public void shouldNotLoadRedisWhenBuildingMemoryPrompt() {
        LedgerMemoryExtractor extractor = Mockito.mock(LedgerMemoryExtractor.class);
        MemoryInjectionBudgetPolicy policy = Mockito.mock(MemoryInjectionBudgetPolicy.class);
        Mockito.when(extractor.extract(ArgumentMatchers.any(LedgerMemoryBuildCommandEntity.class)))
                .thenReturn(SessionMemoryView.builder().sessionId("session-ledger").build());
        Mockito.when(policy.apply(ArgumentMatchers.any(SessionMemoryView.class)))
                .thenReturn(SessionMemoryView.builder().injectionText("连续 Ledger 历史").build());

        MemoryFacade facade = new MemoryFacade(extractor, policy);
        String prompt = facade.buildMemoryPrompt("session-ledger", "run-current", "request-current");

        Assert.assertEquals("连续 Ledger 历史", prompt);
    }

    @Test
    public void shouldReturnEmptyPromptInsteadOfRedisFallbackWhenLedgerIsEmpty() {
        LedgerMemoryExtractor extractor = Mockito.mock(LedgerMemoryExtractor.class);
        MemoryInjectionBudgetPolicy policy = Mockito.mock(MemoryInjectionBudgetPolicy.class);
        Mockito.when(extractor.extract(ArgumentMatchers.any(LedgerMemoryBuildCommandEntity.class)))
                .thenReturn(SessionMemoryView.builder().sessionId("session-empty").build());
        Mockito.when(policy.apply(ArgumentMatchers.any(SessionMemoryView.class)))
                .thenReturn(SessionMemoryView.builder().injectionText("").build());

        MemoryFacade facade = new MemoryFacade(extractor, policy);

        Assert.assertEquals("", facade.buildMemoryPrompt("session-empty", "run-current", "request-current"));
    }
}
