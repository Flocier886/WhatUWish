package com.flocier.test.eval.run;

import com.flocier.application.agent.execute.AgentExecuteCommand;
import com.flocier.application.agent.execute.cancel.RunCancellationRegistry;
import com.flocier.application.agent.execute.react.ReactAgentExecuteStrategy;
import com.flocier.application.agent.stream.AgentSessionStream;
import com.flocier.domain.agent.execute.model.ExecuteCommandEntity;
import com.flocier.domain.agent.execute.react.ReactAgentWorkflowExecuteStrategy;
import com.flocier.domain.agent.ledger.adapter.repository.IRunLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.inject.RunInjectRegistry;
import com.flocier.domain.agent.runtime.config.ReactorConfig;
import com.flocier.domain.agent.runtime.config.StepBudgetPolicy;
import com.flocier.domain.agent.runtime.config.StepBudgetTier;
import com.flocier.domain.agent.runtime.desktopcontrol.DesktopControlRecord;
import com.flocier.domain.agent.runtime.desktopcontrol.DesktopControlRepository;
import com.flocier.domain.agent.runtime.event.RuntimeEventPublisher;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRepository;
import org.junit.Test;
import org.mockito.Mockito;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * OM-15 / KI-AGENT-003：step-budget 按任务类型分层，默认继承服务端基础预算，
 * 不改变现有 dev/prod/test 与 live eval 的有效预算；可选硬上限与覆盖值可配置。
 */
public class StepBudgetLayeringTest {

    private static final String STANDARD_MESSAGE = "解释一下 ReAct 是什么";
    private static final String RESEARCH_MESSAGE = "帮我生成一份 Markdown 报告并下载";

    @Test
    public void policyDefaultsInheritBaseBudgetWithoutChangingLiveBehavior() {
        assertEquals(400, StepBudgetPolicy.of(400, 0, 0, 0).resolve(StepBudgetTier.STANDARD));
        assertEquals(400, StepBudgetPolicy.of(400, 0, 0, 0).resolve(StepBudgetTier.RESEARCH));
        assertEquals(6, StepBudgetPolicy.of(6, 0, 0, 0).resolve(StepBudgetTier.STANDARD));
        assertEquals(6, StepBudgetPolicy.of(6, 0, 0, 0).resolve(StepBudgetTier.RESEARCH));
        assertEquals(200, StepBudgetPolicy.of(200, 0, 0, 0).resolve(StepBudgetTier.STANDARD));
        assertEquals(200, StepBudgetPolicy.of(200, 0, 0, 0).resolve(StepBudgetTier.RESEARCH));
        assertEquals(400, StepBudgetPolicy.of(400, null, null, null).resolve(StepBudgetTier.RESEARCH));
    }

    @Test
    public void policyInvalidBaseAndOverridesFallBackToDefaultBudget() {
        StepBudgetPolicy invalid = StepBudgetPolicy.of(0, -1, -5, -2);
        assertEquals(400, invalid.resolve(StepBudgetTier.STANDARD));
        assertEquals(400, invalid.resolve(StepBudgetTier.RESEARCH));
        assertEquals(400, StepBudgetPolicy.of(null, null, null, null).resolve(StepBudgetTier.STANDARD));
    }

    @Test
    public void policyTierOverridesAndHardCapResolveIndependently() {
        StepBudgetPolicy policy = StepBudgetPolicy.of(400, 40, 150, 0);
        assertEquals(40, policy.resolve(StepBudgetTier.STANDARD));
        assertEquals(150, policy.resolve(StepBudgetTier.RESEARCH));

        StepBudgetPolicy capped = StepBudgetPolicy.of(400, 40, 150, 120);
        assertEquals(40, capped.resolve(StepBudgetTier.STANDARD));
        assertEquals(120, capped.resolve(StepBudgetTier.RESEARCH));

        StepBudgetPolicy inheritedCapped = StepBudgetPolicy.of(400, 0, 0, 100);
        assertEquals(100, inheritedCapped.resolve(StepBudgetTier.STANDARD));
        assertEquals(100, inheritedCapped.resolve(StepBudgetTier.RESEARCH));
    }

    @Test
    public void tierClassificationUsesExistingDeliveryIntentContract() {
        assertEquals(StepBudgetTier.RESEARCH, StepBudgetTier.classify(RESEARCH_MESSAGE));
        assertEquals(StepBudgetTier.STANDARD, StepBudgetTier.classify(STANDARD_MESSAGE));
        assertEquals(StepBudgetTier.STANDARD, StepBudgetTier.classify("不要生成报告，只回答"));
        assertEquals(StepBudgetTier.STANDARD, StepBudgetTier.classify(" "));
        assertEquals(StepBudgetTier.STANDARD, StepBudgetTier.classify(null));
        assertEquals(40, StepBudgetPolicy.of(400, 40, 150, 0).resolve(STANDARD_MESSAGE));
        assertEquals(150, StepBudgetPolicy.of(400, 40, 150, 0).resolve(RESEARCH_MESSAGE));
    }

    @Test
    public void reactorConfigExposesLayeredPolicyWithDocumentedPropertyDefaults() {
        ReactorConfig defaults = new ReactorConfig();
        ReflectionTestUtils.setField(defaults, "reactMaxSteps", 6);
        assertEquals(6, defaults.stepBudgetPolicy().resolve(StepBudgetTier.STANDARD));
        assertEquals(6, defaults.stepBudgetPolicy().resolve(StepBudgetTier.RESEARCH));

        ReactorConfig configured = new ReactorConfig();
        ReflectionTestUtils.setField(configured, "reactMaxSteps", 400);
        ReflectionTestUtils.setField(configured, "stepBudgetStandard", 40);
        ReflectionTestUtils.setField(configured, "stepBudgetResearch", 150);
        ReflectionTestUtils.setField(configured, "stepBudgetMax", 120);
        assertEquals(40, configured.stepBudgetPolicy().resolve(StepBudgetTier.STANDARD));
        assertEquals(120, configured.stepBudgetPolicy().resolve(StepBudgetTier.RESEARCH));
    }

    @Test
    public void executeStrategyAppliesTieredBudgetAndHardCap() throws Exception {
        Harness harness = new Harness(400, 40, 150, 120);

        AgentContext standard = harness.execute("run-standard", STANDARD_MESSAGE, 10, null);
        AgentContext research = harness.execute("run-research", RESEARCH_MESSAGE, 10, null);

        assertEquals("普通任务使用 standard 分层", 40, standard.getMaxStep().intValue());
        assertEquals("交付型任务使用 research 分层并被硬上限 120 夹取", 120, research.getMaxStep().intValue());
        assertEquals(120, harness.lastCommand().getMaxStep().intValue());
    }

    @Test
    public void executeStrategyKeepsDefaultLiveEvalBudgetWhenTiersUnset() throws Exception {
        Harness dev = new Harness(400, 0, 0, 0);
        assertEquals(400, dev.execute("run-dev-standard", STANDARD_MESSAGE, null, null).getMaxStep().intValue());
        assertEquals(400, dev.execute("run-dev-research", RESEARCH_MESSAGE, null, null).getMaxStep().intValue());

        Harness test = new Harness(6, 0, 0, 0);
        assertEquals(6, test.execute("run-test-standard", STANDARD_MESSAGE, null, null).getMaxStep().intValue());
        assertEquals(6, test.execute("run-test-research", RESEARCH_MESSAGE, null, null).getMaxStep().intValue());

        Harness prod = new Harness(200, 0, 0, 0);
        assertEquals(200, prod.execute("run-prod-standard", STANDARD_MESSAGE, null, null).getMaxStep().intValue());
        assertEquals(200, prod.execute("run-prod-research", RESEARCH_MESSAGE, null, null).getMaxStep().intValue());
    }

    @Test
    public void executeStrategyIgnoresClientMaxStepEvenWhenTierResolved() throws Exception {
        Harness harness = new Harness(400, 40, 150, 0);

        AgentContext context = harness.execute("run-client-ignored", STANDARD_MESSAGE, 999, null);

        assertEquals("客户端 maxStep 仍不得覆盖服务端分层预算", 40, context.getMaxStep().intValue());
        assertEquals(40, harness.lastCommand().getMaxStep().intValue());
    }

    @Test
    public void executeStrategyInvalidConfigFallsBackToDefaultConstant() throws Exception {
        Harness harness = new Harness(0, 0, 0, 0);

        AgentContext context = harness.execute("run-invalid-base", RESEARCH_MESSAGE, null, null);

        assertEquals(ReactorConfig.DEFAULT_REACT_MAX_STEPS, context.getMaxStep().intValue());
    }

    @Test
    public void executeStrategyResumeStillPrefersPersistedBudgetOverTier() throws Exception {
        Harness harness = new Harness(400, 40, 150, 120);
        when(harness.runLedgerRepository.findByRunId("source-run")).thenReturn(Optional.of(
                RunLedgerEntity.builder()
                        .runId("source-run")
                        .ext(Map.of(RunLedgerEntity.EXT_MAX_STEP, 7))
                        .build()));
        DesktopControlRecord desktopRecord = new DesktopControlRecord();
        desktopRecord.setControlId("dc-budget");
        desktopRecord.setSourceRunId("source-run");
        desktopRecord.setMaxStep(10);
        when(harness.desktopControlRepository.findByControlId("dc-budget"))
                .thenReturn(Optional.of(desktopRecord));

        AgentContext context = harness.executeResume("run-resume", RESEARCH_MESSAGE, "dc-budget");

        assertEquals("续跑复用源 Run 持久化预算，不被当前分层覆盖",
                7, context.getMaxStep().intValue());
        assertTrue(harness.lastCommand().getMaxStep() == 7);
    }

    private static final class Harness {
        private final ReactAgentExecuteStrategy strategy = new ReactAgentExecuteStrategy();
        private final ReactAgentWorkflowExecuteStrategy workflow =
                Mockito.mock(ReactAgentWorkflowExecuteStrategy.class);
        private final IRunLedgerRepository runLedgerRepository = mock(IRunLedgerRepository.class);
        private final DesktopControlRepository desktopControlRepository = mock(DesktopControlRepository.class);
        private final UserInputRequestRepository userInputRequestRepository =
                mock(UserInputRequestRepository.class);
        private final AtomicReference<AgentContext> lastContext = new AtomicReference<>();
        private final AtomicReference<ExecuteCommandEntity> lastCommand = new AtomicReference<>();

        private Harness(int base, int standard, int research, int cap) throws Exception {
            ReactorConfig reactorConfig = new ReactorConfig();
            ReflectionTestUtils.setField(reactorConfig, "reactMaxSteps", base);
            ReflectionTestUtils.setField(reactorConfig, "stepBudgetStandard", standard);
            ReflectionTestUtils.setField(reactorConfig, "stepBudgetResearch", research);
            ReflectionTestUtils.setField(reactorConfig, "stepBudgetMax", cap);
            ReflectionTestUtils.setField(strategy, "reactAgentWorkflowExecuteStrategy", workflow);
            ReflectionTestUtils.setField(strategy, "runtimeEventPublisher",
                    mock(RuntimeEventPublisher.class));
            ReflectionTestUtils.setField(strategy, "runCancellationRegistry", new RunCancellationRegistry());
            ReflectionTestUtils.setField(strategy, "runLedgerRepository", runLedgerRepository);
            ReflectionTestUtils.setField(strategy, "reactorConfig", reactorConfig);
            ReflectionTestUtils.setField(strategy, "desktopControlRepository", desktopControlRepository);
            ReflectionTestUtils.setField(strategy, "userInputRequestRepository", userInputRequestRepository);
            ReflectionTestUtils.setField(strategy, "runInjectRegistry", new RunInjectRegistry());
            when(runLedgerRepository.findByRunId(anyString())).thenReturn(Optional.empty());
            Mockito.doAnswer(invocation -> {
                lastCommand.set(invocation.getArgument(0));
                lastContext.set(invocation.getArgument(1));
                return null;
            }).when(workflow).execute(any(), any());
        }

        private AgentContext execute(String runId, String message, Integer clientMaxStep, String resumeControlId)
                throws Exception {
            strategy.execute(AgentExecuteCommand.builder()
                    .aiAgentId("agent-budget-tier")
                    .sessionId("session-" + runId)
                    .message(message)
                    .requestId("request-" + runId)
                    .runId(runId)
                    .maxStep(clientMaxStep)
                    .resumeControlId(resumeControlId)
                    .build(), mock(AgentSessionStream.class));
            return lastContext.get();
        }

        private AgentContext executeResume(String runId, String message, String resumeControlId) throws Exception {
            return execute(runId, message, 10, resumeControlId);
        }

        private ExecuteCommandEntity lastCommand() {
            return lastCommand.get();
        }
    }
}
