package com.flocier.domain.agent.runtime.artifact;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.event.RuntimeEventMapper;
import com.flocier.domain.agent.runtime.event.RuntimeEventPublisher;
import com.flocier.domain.ledger.adapter.repository.IArtifactLedgerRepository;
import com.flocier.domain.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.ledger.model.entity.ToolInvocationLedgerEntity;
import lombok.RequiredArgsConstructor;
import org.apache.commons.lang3.StringUtils;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 运行中正式 Artifact 的统一登记入口。
 * Rich Tool 只负责把已校验的协议输入映射为 descriptor，不直接操作 Artifact Ledger 或 Runtime Event。
 */
@Service
@RequiredArgsConstructor
public class ArtifactRuntimeRegistrationService {

    private final ArtifactRuntimeLedgerRecorder ledgerRecorder;
    private final IArtifactLedgerRepository artifactRepository;
    private final RuntimeEventMapper runtimeEventMapper;
    private final RuntimeEventPublisher runtimeEventPublisher;

    @Transactional
    public ArtifactRuntimeRegistrationResult register(ArtifactRuntimeRegistrationRequest request) {
        validate(request);
        ToolInvocationLedgerEntity invocation = request.getToolInvocation();
        ArtifactRuntimeSource source = request.getSource();
        ArtifactRuntimeDescriptor descriptor = request.getDescriptor();
        String idempotencyKey = ledgerRecorder.idempotencyKeyFor(source, descriptor);
        ArtifactLedgerEntity existing = artifactRepository.findByIdempotencyKey(idempotencyKey).orElse(null);

        ArtifactLedgerEntity artifact = existing;
        if (artifact == null) {
            artifact = ledgerRecorder.recordBinding(invocation, runtimeResult(invocation),
                    ArtifactRuntimeBinding.builder().source(source).descriptor(descriptor).build());
        }
        if (artifact == null) {
            throw new IllegalStateException("Artifact 运行中登记未通过统一账本准入");
        }

        AgentContext context = request.getContext();
        context.requireArtifactRuntimeRegistry().register(source, descriptor);
        return new ArtifactRuntimeRegistrationResult(artifact, existing == null);
    }

    /** 由 Artifact 模块拥有 Artifact 事件映射和提交后发布；调用方只决定与其他已持久化事实的顺序。 */
    public void publishCreatedAfterCommit(ArtifactRuntimeRegistrationResult result, AgentContext context) {
        if (result == null || !result.isCreated() || result.getArtifact() == null) {
            return;
        }
        runtimeEventPublisher.publishAfterCommit(
                runtimeEventMapper.artifactCreated(result.getArtifact(), agentId(context))
        );
    }

    public ArtifactRuntimeRegistrationResult registerAndPublish(ArtifactRuntimeRegistrationRequest request) {
        ArtifactRuntimeRegistrationResult result = register(request);
        publishCreatedAfterCommit(result, request.getContext());
        return result;
    }

    private void validate(ArtifactRuntimeRegistrationRequest request) {
        if (request == null || request.getContext() == null || request.getToolInvocation() == null
                || request.getSource() == null || request.getDescriptor() == null) {
            throw new IllegalArgumentException("Artifact 运行中登记上下文不完整");
        }
        ToolInvocationLedgerEntity invocation = request.getToolInvocation();
        ArtifactRuntimeSource source = request.getSource();
        ArtifactRuntimeDescriptor descriptor = request.getDescriptor();
        if (StringUtils.isAnyBlank(invocation.getToolInvocationId(), invocation.getRunId(), invocation.getToolCallId())
                || !descriptor.hasStableLocation()
                || StringUtils.isBlank(descriptor.getArtifactId())
                || !StringUtils.equals(invocation.getToolCallId(), source.getToolCallId())) {
            throw new IllegalArgumentException("Artifact 运行中登记缺少稳定身份或与 Tool Invocation 不一致");
        }
    }

    private ToolExecutionResult runtimeResult(ToolInvocationLedgerEntity invocation) {
        return ToolExecutionResult.builder().toolName(invocation.getToolName()).build();
    }

    private String agentId(AgentContext context) {
        Object value = context.getAttribute("agentId");
        return value == null ? null : String.valueOf(value);
    }
}
