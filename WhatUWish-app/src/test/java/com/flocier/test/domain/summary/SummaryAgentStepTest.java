package com.flocier.test.domain.summary;

import com.flocier.domain.agent.ledger.adapter.repository.IArtifactLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.ILlmInvocationLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.IRunLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.ISessionLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.IToolInvocationLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.LlmInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.service.LedgerRecordingService;
import com.flocier.domain.agent.runtime.RuntimeDependencies;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.react.prompt.ReactPromptTemplateRenderer;
import com.flocier.domain.agent.runtime.agent.summary.SummaryAgent;
import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeFormatter;
import com.flocier.domain.agent.runtime.artifact.selection.ArtifactSelectionParser;
import com.flocier.domain.agent.runtime.config.ReactorConfig;
import com.flocier.domain.agent.runtime.llm.LLM;
import com.flocier.domain.agent.runtime.llm.LlmRequest;
import com.flocier.domain.agent.runtime.llm.LlmResponse;
import org.junit.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.Optional;

import static org.junit.Assert.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** T-06 P2：后置 summary 不新增 ReAct 步，预算耗尽时账本 stepNo 收敛到 maxStep。 */
public class SummaryAgentStepTest {

    @Test
    public void shouldClampSummaryLedgerStepToBudgetWhenMaxStepReached() {
        SummaryRun run = runSummary(1, 2);

        assertEquals("summary 的账本 step 应 clamp 到 maxStep", 1, run.request().getAttributes().get("step"));
        assertEquals("summary 不得新增 ReAct 步", 2, run.context().getCurrentStep().intValue());
        assertEquals(Integer.valueOf(1), ledgerStepNo(run.request()));
    }

    @Test
    public void shouldKeepNormalLongTaskSummaryStepUnchanged() {
        SummaryRun run = runSummary(400, 15);

        assertEquals(15, run.request().getAttributes().get("step"));
        assertEquals(15, run.context().getCurrentStep().intValue());
        assertEquals(Integer.valueOf(15), ledgerStepNo(run.request()));
    }

    private SummaryRun runSummary(int maxStep, int currentStep) {
        LLM llm = mock(LLM.class);
        when(llm.call(any())).thenReturn(LlmResponse.builder().text("汇总结果").build());

        SummaryAgent agent = new SummaryAgent();
        ReflectionTestUtils.setField(agent, "llm", llm);
        ReflectionTestUtils.setField(agent, "runtimeDependencies", new RuntimeDependencies(new ReactorConfig()));
        ReflectionTestUtils.setField(agent, "promptTemplateRenderer", new ReactPromptTemplateRenderer());
        ReflectionTestUtils.setField(agent, "artifactRuntimeFormatter", new ArtifactRuntimeFormatter());
        ReflectionTestUtils.setField(agent, "artifactSelectionParser", new ArtifactSelectionParser());

        AgentContext context = AgentContext.builder()
                .requestId("request-summary-" + maxStep + "-" + currentStep)
                .sessionId("session-summary")
                .maxStep(maxStep)
                .currentStep(currentStep)
                .build();

        agent.run(context);

        ArgumentCaptor<LlmRequest> captor = ArgumentCaptor.forClass(LlmRequest.class);
        verify(llm).call(captor.capture());
        return new SummaryRun(context, captor.getValue());
    }

    private Integer ledgerStepNo(LlmRequest request) {
        ILlmInvocationLedgerRepository llmRepository = mock(ILlmInvocationLedgerRepository.class);
        IRunLedgerRepository runRepository = mock(IRunLedgerRepository.class);
        when(llmRepository.findByIdempotencyKey(anyString())).thenReturn(Optional.empty());
        when(runRepository.findByRunId(anyString())).thenReturn(Optional.empty());

        LedgerRecordingService ledger = new LedgerRecordingService(
                mock(ISessionLedgerRepository.class),
                runRepository,
                llmRepository,
                mock(IToolInvocationLedgerRepository.class),
                mock(IArtifactLedgerRepository.class));

        LlmInvocationLedgerEntity entity = ledger.recordLlmCall(
                request, LlmResponse.builder().text("汇总结果").build());
        return entity.getStepNo();
    }

    private record SummaryRun(AgentContext context, LlmRequest request) {
    }
}
