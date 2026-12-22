package com.flocier.test.application.execute;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.flocier.application.agent.execute.AgentExecuteCommand;
import com.flocier.application.agent.execute.cancel.RunCancellationRegistry;
import com.flocier.application.agent.execute.react.ReactAgentExecuteStrategy;
import com.flocier.application.agent.stream.AgentSessionStream;
import com.flocier.domain.agent.execute.model.ExecuteCommandEntity;
import com.flocier.domain.agent.execute.react.ReactAgentWorkflowExecuteStrategy;
import com.flocier.domain.agent.ledger.adapter.repository.IRunLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.service.LedgerRecordingService;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.AbstractThinkActAgent;
import com.flocier.domain.agent.runtime.agent.react.plan.ReactThinkResult;
import com.flocier.domain.agent.runtime.config.ReactorConfig;
import com.flocier.domain.agent.runtime.desktopcontrol.DesktopControlRecord;
import com.flocier.domain.agent.runtime.desktopcontrol.DesktopControlRepository;
import com.flocier.domain.agent.runtime.agent.inject.RunInjectRegistry;
import com.flocier.domain.agent.runtime.event.RuntimeEventPublisher;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRecord;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryArtifactLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryLlmInvocationLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryRunLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemorySessionLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryToolInvocationLedgerRepository;
import org.junit.After;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.mockito.Mockito;
import org.slf4j.LoggerFactory;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicReference;
import java.util.stream.Collectors;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;

/**
 * T-20261205-06 / D-026：服务端唯一决定步数预算。
 *
 * <p>客户端 maxStep 不得覆盖配置；显式配置 1 必须按 1 截断；
 * 续跑必须恢复源 Run 创建时落库的预算。</p>
 */
public class ReactAgentStepBudgetResolutionTest {

    private Logger strategyLogger;
    private ListAppender<ILoggingEvent> appender;
    private Level previousLevel;

    @Before
    public void attachAppender() {
        strategyLogger = (Logger) LoggerFactory.getLogger(ReactAgentExecuteStrategy.class);
        appender = new ListAppender<>();
        appender.start();
        previousLevel = strategyLogger.getLevel();
        strategyLogger.setLevel(Level.INFO);
        strategyLogger.addAppender(appender);
    }

    @After
    public void detachAppender() {
        strategyLogger.detachAppender(appender);
        strategyLogger.setLevel(previousLevel);
        appender.stop();
    }

    @Test
    public void shouldIgnoreClientMaxStepAndUseConfiguredBudget() throws Exception {
        Harness harness = new Harness(400);
        AtomicReference<AgentContext> capturedContext = new AtomicReference<>();
        AtomicReference<ExecuteCommandEntity> capturedCommand = new AtomicReference<>();
        harness.capture(capturedContext, capturedCommand);

        harness.strategy.execute(AgentExecuteCommand.builder()
                .aiAgentId("agent-budget")
                .sessionId("session-budget")
                .message("hi")
                .requestId("request-budget")
                .runId("run-budget")
                .maxStep(10)
                .build(), Mockito.mock(AgentSessionStream.class));

        Assert.assertEquals("请求携带 10 时仍按服务端配置 400 执行",
                400, capturedContext.get().getMaxStep().intValue());
        Assert.assertEquals(400, capturedCommand.get().getMaxStep().intValue());
        String logs = logs();
        Assert.assertTrue("应 warn 出被忽略的客户端值", logs.contains("ignoredMaxStep=10"));
        Assert.assertTrue("warn 必须带 runId", logs.contains("runId=run-budget"));
    }

    @Test
    public void shouldTruncateAtExplicitConfiguredBudgetOfOne() throws Exception {
        Harness harness = new Harness(1);
        AtomicReference<AgentContext> capturedContext = new AtomicReference<>();
        ProbeAgent probe = new ProbeAgent();
        Mockito.doAnswer(invocation -> {
            AgentContext context = invocation.getArgument(1);
            capturedContext.set(context);
            probe.run(context);
            return null;
        }).when(harness.workflow).execute(any(), any());

        harness.strategy.execute(AgentExecuteCommand.builder()
                .aiAgentId("agent-one")
                .sessionId("session-one")
                .message("long task")
                .requestId("request-one")
                .runId("run-one")
                .maxStep(10)
                .build(), Mockito.mock(AgentSessionStream.class));

        Assert.assertEquals(1, capturedContext.get().getMaxStep().intValue());
        Assert.assertEquals("配置 1 时只能执行 1 个 think→act 轮次", 1, probe.thinkCalls);
        Assert.assertEquals(2, capturedContext.get().getCurrentStep().intValue());
        Assert.assertEquals("max_step_reached", capturedContext.get().getFinishReason());
    }

    @Test
    public void shouldResumeWithPersistedBudgetFromSourceRun() throws Exception {
        Harness harness = new Harness(400);
        RunLedgerEntity sourceRun = RunLedgerEntity.builder()
                .runId("source-run")
                .ext(Map.of(RunLedgerEntity.EXT_MAX_STEP, 7))
                .build();
        when(harness.runLedgerRepository.findByRunId("source-run")).thenReturn(Optional.of(sourceRun));
        DesktopControlRecord desktopRecord = new DesktopControlRecord();
        desktopRecord.setControlId("dc-1");
        desktopRecord.setSourceRunId("source-run");
        desktopRecord.setMaxStep(10);
        when(harness.desktopControlRepository.findByControlId("dc-1")).thenReturn(Optional.of(desktopRecord));

        AtomicReference<AgentContext> capturedContext = new AtomicReference<>();
        AtomicReference<ExecuteCommandEntity> capturedCommand = new AtomicReference<>();
        harness.capture(capturedContext, capturedCommand);

        harness.strategy.execute(AgentExecuteCommand.builder()
                .aiAgentId("agent-resume")
                .sessionId("session-resume")
                .message("")
                .requestId("request-resume")
                .runId("resume-run")
                .resumeControlId("dc-1")
                .maxStep(10)
                .build(), Mockito.mock(AgentSessionStream.class));

        Assert.assertEquals("续跑必须使用源 Run 持久化的 7，而不是接管记录或请求上的 10",
                7, capturedContext.get().getMaxStep().intValue());
        Assert.assertEquals(7, capturedCommand.get().getMaxStep().intValue());
        Assert.assertTrue(logs().contains("effectiveMaxStep=7"));
    }

    @Test
    public void shouldResumeHitlWithPersistedBudgetFromSourceRun() throws Exception {
        Harness harness = new Harness(400);
        when(harness.runLedgerRepository.findByRunId("hitl-source-run")).thenReturn(Optional.of(
                RunLedgerEntity.builder()
                        .runId("hitl-source-run")
                        .ext(Map.of(RunLedgerEntity.EXT_MAX_STEP, 3))
                        .build()));
        UserInputRequestRecord inputRecord = new UserInputRequestRecord();
        inputRecord.setRequestId("ui-1");
        inputRecord.setRunId("hitl-source-run");
        when(harness.userInputRequestRepository.findByRequestId("ui-1")).thenReturn(Optional.of(inputRecord));

        AtomicReference<AgentContext> capturedContext = new AtomicReference<>();
        harness.capture(capturedContext, new AtomicReference<>());

        harness.strategy.execute(AgentExecuteCommand.builder()
                .aiAgentId("agent-hitl")
                .sessionId("session-hitl")
                .message("")
                .requestId("request-hitl")
                .runId("hitl-resume-run")
                .resumeUserInputId("ui-1")
                .build(), Mockito.mock(AgentSessionStream.class));

        Assert.assertEquals(3, capturedContext.get().getMaxStep().intValue());
    }

    @Test
    public void shouldPersistEffectiveBudgetWhenRunStarts() {
        InMemoryRunLedgerRepository runRepository = new InMemoryRunLedgerRepository();
        LedgerRecordingService recordingService = new LedgerRecordingService(
                new InMemorySessionLedgerRepository(),
                runRepository,
                new InMemoryLlmInvocationLedgerRepository(),
                new InMemoryToolInvocationLedgerRepository(),
                new InMemoryArtifactLedgerRepository());
        AgentContext context = AgentContext.builder()
                .requestId("request-persist")
                .sessionId("session-persist")
                .maxStep(400)
                .build();
        context.setAttribute("runId", "run-persist");

        recordingService.recordRunStarted(context, "agent-persist", "runtime_event");

        RunLedgerEntity run = runRepository.findByRunId("run-persist").orElseThrow(AssertionError::new);
        Assert.assertEquals(400, ((Number) run.getExt().get(RunLedgerEntity.EXT_MAX_STEP)).intValue());
    }

    private String logs() {
        return appender.list.stream()
                .map(ILoggingEvent::getFormattedMessage)
                .collect(Collectors.joining("\n"));
    }

    private static final class Harness {
        private final ReactAgentExecuteStrategy strategy = new ReactAgentExecuteStrategy();
        private final ReactAgentWorkflowExecuteStrategy workflow =
                Mockito.mock(ReactAgentWorkflowExecuteStrategy.class);
        private final IRunLedgerRepository runLedgerRepository = Mockito.mock(IRunLedgerRepository.class);
        private final DesktopControlRepository desktopControlRepository =
                Mockito.mock(DesktopControlRepository.class);
        private final UserInputRequestRepository userInputRequestRepository =
                Mockito.mock(UserInputRequestRepository.class);

        private Harness(int configuredMaxStep) {
            ReactorConfig reactorConfig = new ReactorConfig();
            ReflectionTestUtils.setField(reactorConfig, "reactMaxSteps", configuredMaxStep);
            ReflectionTestUtils.setField(strategy, "reactAgentWorkflowExecuteStrategy", workflow);
            ReflectionTestUtils.setField(strategy, "runtimeEventPublisher",
                    Mockito.mock(RuntimeEventPublisher.class));
            ReflectionTestUtils.setField(strategy, "runCancellationRegistry", new RunCancellationRegistry());
            ReflectionTestUtils.setField(strategy, "runLedgerRepository", runLedgerRepository);
            ReflectionTestUtils.setField(strategy, "reactorConfig", reactorConfig);
            ReflectionTestUtils.setField(strategy, "desktopControlRepository", desktopControlRepository);
            ReflectionTestUtils.setField(strategy, "userInputRequestRepository", userInputRequestRepository);
            ReflectionTestUtils.setField(strategy, "runInjectRegistry", new RunInjectRegistry());
            when(runLedgerRepository.findByRunId(anyString())).thenReturn(Optional.empty());
        }

        private void capture(AtomicReference<AgentContext> context,
                             AtomicReference<ExecuteCommandEntity> command) throws Exception {
            Mockito.doAnswer(invocation -> {
                command.set(invocation.getArgument(0));
                context.set(invocation.getArgument(1));
                return null;
            }).when(workflow).execute(any(), any());
        }
    }

    private static final class ProbeAgent extends AbstractThinkActAgent {
        private int thinkCalls;

        @Override
        protected ReactThinkResult think(AgentContext context) {
            thinkCalls++;
            return ReactThinkResult.builder()
                    .thought("step-" + context.getCurrentStep())
                    .build();
        }

        @Override
        protected void act(AgentContext context, ReactThinkResult thinkResult) {
            // 无工具，只验证预算截断。
        }
    }
}
