package com.flocier.application.agent.execute;

import com.flocier.application.agent.catalog.RuntimeAgentCatalog;
import com.flocier.application.agent.catalog.RuntimeAgentDescriptor;
import com.flocier.application.agent.execute.cancel.RunCancellationRegistry;
import com.flocier.application.agent.execute.react.ReactAgentExecuteStrategy;
import com.flocier.application.agent.auth.UserContextScope;
import com.flocier.application.agent.desktopcontrol.DesktopControlApplicationService;
import com.flocier.application.agent.stream.NoopAgentSessionStream;
import com.flocier.domain.agent.runtime.llm.retry.LlmFailureInspector;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.UserRole;
import jakarta.annotation.Resource;
import lombok.extern.slf4j.Slf4j;
import org.slf4j.MDC;
import org.springframework.stereotype.Service;

import java.util.Map;
import java.util.concurrent.ThreadPoolExecutor;

/**
 * 为 Runtime Event API 调度非数据库注册的运行时 Agent。
 *
 * <p>ReAct Runtime 是由运行时目录明确声明的独立能力，不读取旧 Agent 配置表。</p>
 */
@Slf4j
@Service
public class RuntimeAgentExecutionService {

    @Resource
    private RuntimeAgentCatalog runtimeAgentCatalog;
    @Resource
    private ReactAgentExecuteStrategy reactAgentExecuteStrategy;
    @Resource
    private DesktopControlApplicationService desktopControlApplicationService;
    @Resource
    private ThreadPoolExecutor threadPoolExecutor;
    @Resource
    private RunCancellationRegistry runCancellationRegistry;

    public void dispatch(AgentExecuteCommand command) {
        RuntimeAgentDescriptor agent = runtimeAgentCatalog.requireAvailableAgent(command.getAiAgentId());
        AuthenticatedUser user = currentUser(command);
        Map<String, String> capturedMdc = MDC.getCopyOfContextMap();
        // 请求线程先登记，保证运行刚启动的窗口内停止不会因“无活跃令牌”被误判；
        // 同一会话已有活跃 Run 时在这里以 409 拒绝第二个请求。
        registerCancellationToken(command, true);
        try {
            threadPoolExecutor.execute(() -> UserContextScope.run(user, capturedMdc,
                    () -> executeReact(command, agent)));
        } catch (RuntimeException rejection) {
            runCancellationRegistry.remove(command.getRunId());
            throw rejection;
        }
    }

    public void dispatchResume(AgentExecuteCommand command) {
        RuntimeAgentDescriptor agent = runtimeAgentCatalog.requireAvailableAgent(command.getAiAgentId());
        AuthenticatedUser user = currentUser(command);
        Map<String, String> capturedMdc = MDC.getCopyOfContextMap();
        // 续跑同样占会话门：同一会话已有活跃 Run 时在派发前 409，
        // 避免 HITL/桌面接管与新 Run 并发改写同一会话。
        registerCancellationToken(command, true);
        try {
            threadPoolExecutor.execute(() -> UserContextScope.run(user, capturedMdc, () -> {
                boolean success = false;
                try {
                    reactAgentExecuteStrategy.execute(command, new NoopAgentSessionStream());
                    success = true;
                } catch (Exception e) {
                    if (isUserCancellation(e)) {
                        log.info("resume cancelled, controlId={}, userInputId={}, runId={}",
                                command.getResumeControlId(), command.getResumeUserInputId(), command.getRunId());
                    } else {
                        log.error("resume failed, controlId={}, userInputId={}, runId={}",
                                command.getResumeControlId(), command.getResumeUserInputId(), command.getRunId(), e);
                    }
                } finally {
                    // 桌面接管与 HITL 续跑共用调度入口，只有桌面接管需要回写完成状态。
                    if (command.getResumeControlId() != null) {
                        desktopControlApplicationService.finish(command.getResumeControlId(), success);
                    }
                    // 与执行策略内的 finally 幂等；策略在登记前失败时也不会遗留取消令牌。
                    runCancellationRegistry.remove(command.getRunId());
                }
            }));
        } catch (RuntimeException rejection) {
            runCancellationRegistry.remove(command.getRunId());
            throw rejection;
        }
    }

    /** 旧入口可能没有稳定 runId；由执行策略自行生成并登记，这里只处理已分配的情况。 */
    private void registerCancellationToken(AgentExecuteCommand command, boolean gateSession) {
        if (command.getRunId() != null && !command.getRunId().isBlank()) {
            runCancellationRegistry.register(command.getRunId(),
                    gateSession ? command.getSessionId() : null);
        }
    }

    /** 优先使用请求线程绑定的完整身份；离线或内部调用退化为命令中的 userId。 */
    private AuthenticatedUser currentUser(AgentExecuteCommand command) {
        AuthenticatedUser current = UserRequestContext.current();
        if (current != null) {
            return current;
        }
        if (command.getUserId() == null || command.getUserId().isBlank()) {
            return null;
        }
        return new AuthenticatedUser(command.getUserId(), null, UserRole.USER);
    }

    private void executeReact(AgentExecuteCommand command, RuntimeAgentDescriptor agent) {
        try {
            reactAgentExecuteStrategy.execute(command, new NoopAgentSessionStream());
        } catch (Exception e) {
            if (isUserCancellation(e)) {
                // 用户主动停止是正常终态路径，不进入 ERROR 告警；执行策略已将 Run 落账为 CANCELLED。
                log.info("runtime agent execute cancelled, agentId={}, runId={}, requestId={}",
                    agent.getAgentId(), command.getRunId(), command.getRequestId());
            } else {
                log.error("runtime agent execute failed, agentId={}, runId={}, requestId={}",
                    agent.getAgentId(), command.getRunId(), command.getRequestId(), e);
            }
            // 执行策略的 finally 正常会注销；这里兜底策略在登记/初始化前失败的情况，
            // 避免会话门与取消令牌永久占用。remove 幂等。
            runCancellationRegistry.remove(command.getRunId());
        }
    }

    /** 与模型重试层共用取消判定：本域取消异常及被包装的取消/中断均视为用户取消。 */
    private boolean isUserCancellation(Throwable error) {
        return LlmFailureInspector.isCancellation(error);
    }
}
