package com.flocier.application.agent.execute;

import com.flocier.application.agent.catalog.RuntimeAgentCatalog;
import com.flocier.application.agent.catalog.RuntimeAgentDescriptor;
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

    public void dispatch(AgentExecuteCommand command) {
        RuntimeAgentDescriptor agent = runtimeAgentCatalog.requireAvailableAgent(command.getAiAgentId());
        AuthenticatedUser user = currentUser(command);
        Map<String, String> capturedMdc = MDC.getCopyOfContextMap();
        threadPoolExecutor.execute(() -> UserContextScope.run(user, capturedMdc,
                () -> executeReact(command, agent)));
    }

    public void dispatchResume(AgentExecuteCommand command) {
        RuntimeAgentDescriptor agent = runtimeAgentCatalog.requireAvailableAgent(command.getAiAgentId());
        AuthenticatedUser user = currentUser(command);
        Map<String, String> capturedMdc = MDC.getCopyOfContextMap();
        threadPoolExecutor.execute(() -> UserContextScope.run(user, capturedMdc, () -> {
            boolean success = false;
            try {
                reactAgentExecuteStrategy.execute(command, new NoopAgentSessionStream());
                success = true;
            } catch (Exception e) {
                log.error("desktop resume failed, controlId={}, runId={}", command.getResumeControlId(), command.getRunId(), e);
            } finally {
                desktopControlApplicationService.finish(command.getResumeControlId(), success);
            }
        }));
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
