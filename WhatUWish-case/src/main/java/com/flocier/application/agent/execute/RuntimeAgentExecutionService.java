package com.flocier.application.agent.execute;

import com.flocier.application.agent.catalog.RuntimeAgentCatalog;
import com.flocier.application.agent.catalog.RuntimeAgentDescriptor;
import com.flocier.application.agent.execute.cancel.RunCancellationRegistry;
import com.flocier.application.agent.execute.react.ReactAgentExecuteStrategy;
import com.flocier.application.agent.auth.UserContextScope;
import com.flocier.application.agent.desktopcontrol.DesktopControlApplicationService;
import com.flocier.application.agent.stream.NoopAgentSessionStream;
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
        // 请求线程先登记，保证运行刚启动的窗口内停止不会因“无活跃令牌”被误判。
        registerCancellationToken(command);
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
        registerCancellationToken(command);
        try {
            threadPoolExecutor.execute(() -> UserContextScope.run(user, capturedMdc, () -> {
                boolean success = false;
                try {
                    reactAgentExecuteStrategy.execute(command, new NoopAgentSessionStream());
                    success = true;
                } catch (Exception e) {
                    log.error("resume failed, controlId={}, userInputId={}, runId={}",
                            command.getResumeControlId(), command.getResumeUserInputId(), command.getRunId(), e);
                } finally {
                    // 桌面接管与 HITL 续跑共用调度入口，只有桌面接管需要回写完成状态。
                    if (command.getResumeControlId() != null) {
                        desktopControlApplicationService.finish(command.getResumeControlId(), success);
                    }
                }
            }));
        } catch (RuntimeException rejection) {
            runCancellationRegistry.remove(command.getRunId());
            throw rejection;
        }
    }

    /** 旧入口可能没有稳定 runId；由执行策略自行生成并登记，这里只处理已分配的情况。 */
    private void registerCancellationToken(AgentExecuteCommand command) {
        if (command.getRunId() != null && !command.getRunId().isBlank()) {
            runCancellationRegistry.register(command.getRunId());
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
            log.error("runtime agent execute failed, agentId={}, runId={}, requestId={}",
                agent.getAgentId(), command.getRunId(), command.getRequestId(), e);
        }
    }
}
