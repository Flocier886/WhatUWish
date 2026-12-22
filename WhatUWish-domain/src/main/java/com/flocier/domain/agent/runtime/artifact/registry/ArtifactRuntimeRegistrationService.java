package com.flocier.domain.agent.runtime.artifact.registry;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.artifact.lifecycle.ArtifactIdentity;
import com.flocier.domain.agent.runtime.artifact.lifecycle.ArtifactLifecycleResult;
import com.flocier.domain.agent.runtime.artifact.lifecycle.ArtifactLifecycleService;
import com.flocier.domain.agent.runtime.artifact.lifecycle.ArtifactRegistrationCommand;
import com.flocier.domain.agent.runtime.event.RuntimeEventMapper;
import com.flocier.domain.agent.runtime.event.RuntimeEventPublisher;
import com.flocier.domain.agent.ledger.adapter.repository.IArtifactLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.ToolInvocationLedgerEntity;
import lombok.RequiredArgsConstructor;
import org.apache.commons.lang3.StringUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 运行中正式 Artifact 的统一登记入口。
 * Rich Tool 只负责把已校验的协议输入映射为 descriptor，不直接操作 Artifact Ledger 或 Runtime Event。
 */
@Service
public class ArtifactRuntimeRegistrationService {

    private final ArtifactLifecycleService lifecycleService;
    private final RuntimeEventMapper runtimeEventMapper;
    private final RuntimeEventPublisher runtimeEventPublisher;

    /** 兼容旧单测构造：从 recorder 复用同一 lifecycle。 */
    public ArtifactRuntimeRegistrationService(ArtifactRuntimeLedgerRecorder ledgerRecorder,
                                              IArtifactLedgerRepository artifactRepository,
                                              RuntimeEventMapper runtimeEventMapper,
                                              RuntimeEventPublisher runtimeEventPublisher) {
        this(ledgerRecorder.lifecycle(), runtimeEventMapper, runtimeEventPublisher);
    }

    @Autowired
    public ArtifactRuntimeRegistrationService(ArtifactLifecycleService lifecycleService,
                                              RuntimeEventMapper runtimeEventMapper,
                                              RuntimeEventPublisher runtimeEventPublisher) {
        this.lifecycleService = lifecycleService;
        this.runtimeEventMapper = runtimeEventMapper;
        this.runtimeEventPublisher = runtimeEventPublisher;
    }

    @Transactional
    public ArtifactRuntimeRegistrationResult register(ArtifactRuntimeRegistrationRequest request) {
        validate(request);
        ArtifactLifecycleResult result = lifecycleService.register(
                command(request.getContext(), request.getToolInvocation(), request.getSource(), request.getDescriptor()));
        if (result.getEntity() == null) {
            throw new IllegalStateException("Artifact 运行中登记未通过统一账本准入");
        }
        AgentContext context = request.getContext();
        ArtifactRuntimeDescriptor normalized = normalizedDescriptor(request.getDescriptor(), result.getEntity());
        context.requireArtifactRuntimeRegistry().register(request.getSource(), normalized);
        return new ArtifactRuntimeRegistrationResult(result.getEntity(), result.isCreated(), result.isUpdated());
    }

    /** 由 Artifact 模块拥有 Artifact 事件映射和提交后发布；调用方只决定与其他已持久化事实的顺序。 */
    public void publishCreatedAfterCommit(ArtifactRuntimeRegistrationResult result, AgentContext context) {
        publishCreatedAfterCommit(result, context, null);
    }

    /** 携带持久化工具步骤号；缺失/旧调用保持 null，不伪造步骤。 */
    public void publishCreatedAfterCommit(ArtifactRuntimeRegistrationResult result, AgentContext context,
                                          Integer stepNo) {
        // D1=B：只有首建发 ARTIFACT_CREATED；同 ID 版本更新不发现场事件。
        if (result == null || !result.isCreated() || result.getArtifact() == null) {
            return;
        }
        runtimeEventPublisher.publishAfterCommit(
                runtimeEventMapper.artifactCreated(result.getArtifact(), agentId(context), stepNo)
        );
    }

    public ArtifactRuntimeRegistrationResult registerAndPublish(ArtifactRuntimeRegistrationRequest request) {
        ArtifactRuntimeRegistrationResult result = register(request);
        publishCreatedAfterCommit(result, request.getContext(),
                request.getToolInvocation() == null ? null : request.getToolInvocation().getStepNo());
        return result;
    }

    /** 材料工具一次可能生成多个文件；先整批校验，数据库事务失败时回滚并延后发布事件。 */
    @Transactional
    public List<ArtifactRuntimeRegistrationResult> registerBatchAndPublish(
            AgentContext context, ToolInvocationLedgerEntity invocation,
            ArtifactRuntimeSource source, List<ArtifactRuntimeDescriptor> descriptors) {
        List<ArtifactRuntimeRegistrationResult> results = new ArrayList<>();
        // 先校验整批描述，再写入第一条账本，避免尾部无效对象造成部分登记。
        for (ArtifactRuntimeDescriptor descriptor : descriptors) {
            validate(ArtifactRuntimeRegistrationRequest.builder()
                    .context(context).toolInvocation(invocation).source(source).descriptor(descriptor).build());
        }
        for (ArtifactRuntimeDescriptor descriptor : descriptors) {
            ArtifactLifecycleResult result = lifecycleService.register(
                    command(context, invocation, source, descriptor));
            if (result.getEntity() == null) {
                throw new IllegalStateException("材料产物账本登记失败");
            }
            results.add(new ArtifactRuntimeRegistrationResult(
                    result.getEntity(), result.isCreated(), result.isUpdated()));
        }
        // 批次账本写完后才更新运行期 Registry；数据库提交失败仍需调用方撤回声明。
        for (int index = 0; index < descriptors.size(); index++) {
            ArtifactLedgerEntity entity = results.get(index).getArtifact();
            context.requireArtifactRuntimeRegistry().register(source,
                    normalizedDescriptor(descriptors.get(index), entity));
        }
        for (ArtifactRuntimeRegistrationResult result : results) {
            publishCreatedAfterCommit(result, context, invocation == null ? null : invocation.getStepNo());
        }
        return List.copyOf(results);
    }

    private ArtifactRegistrationCommand command(AgentContext context, ToolInvocationLedgerEntity invocation,
                                                 ArtifactRuntimeSource source,
                                                 ArtifactRuntimeDescriptor descriptor) {
        String runId = firstNonBlank(invocation.getRunId(), source.getRunId());
        String relativePath = ArtifactIdentity.relativePathFrom(descriptor, source);
        Map<String, Object> ext = new LinkedHashMap<>();
        ext.put("runtimeRegistry", "ArtifactRuntimeRegistry");
        ext.put("artifactKey", descriptor.getArtifactId());
        ext.put("toolName", invocation.getToolName());
        ext.put("metadata", descriptor.getMetadata());
        return ArtifactRegistrationCommand.builder()
                .runId(runId)
                .sessionId(firstNonBlank(invocation.getSessionId(), source.getSessionId()))
                .requestId(firstNonBlank(invocation.getRequestId(), source.getRequestId()))
                .traceId(firstNonBlank(invocation.getTraceId(), source.getTraceId()))
                .toolInvocationId(invocation.getToolInvocationId())
                .toolCallId(firstNonBlank(invocation.getToolCallId(), source.getToolCallId()))
                .sourceType(firstNonBlank(descriptor.getSourceType(), source.getToolName()))
                .sourceId(firstNonBlank(descriptor.getSourceId(), invocation.getToolInvocationId()))
                .sourceName(firstNonBlank(descriptor.getSourceName(), source.getToolName(), invocation.getToolName()))
                .artifactRole(firstNonBlank(descriptor.getArtifactRole(), "output"))
                .visibility(firstNonBlank(descriptor.getVisibility(), "visible"))
                .artifactType(firstNonBlank(descriptor.getArtifactType(), "file"))
                .artifactName(firstNonBlank(descriptor.getName(), descriptor.getFileName()))
                .fileName(firstNonBlank(descriptor.getFileName(), descriptor.getName()))
                .storageType(descriptor.getStorageType())
                .storageRef(descriptor.getStorageRef())
                .storageKey(descriptor.getStorageKey())
                .downloadUrl(descriptor.getDownloadUrl())
                .previewUrl(descriptor.getPreviewUrl())
                .contentSummary(descriptor.getContentSummary())
                .mimeType(descriptor.getMimeType())
                .fileSize(descriptor.getFileSize())
                .size(descriptor.getFileSize())
                .fileHash(descriptor.getFileHash())
                .relativePath(relativePath)
                .descriptorArtifactId(descriptor.getArtifactId())
                .metadata(descriptor.getMetadata() == null ? Map.of() : descriptor.getMetadata())
                .ext(ext)
                .build();
    }

    private ArtifactRuntimeDescriptor normalizedDescriptor(ArtifactRuntimeDescriptor descriptor,
                                                           ArtifactLedgerEntity entity) {
        if (descriptor == null || entity == null || StringUtils.isBlank(entity.getArtifactId())) {
            return descriptor;
        }
        return descriptor.toBuilder().artifactId(entity.getArtifactId()).build();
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

    private String agentId(AgentContext context) {
        Object value = context == null ? null : context.getAttribute("agentId");
        return value == null ? null : String.valueOf(value);
    }

    private String firstNonBlank(String... values) {
        if (values == null) {
            return null;
        }
        for (String value : values) {
            if (StringUtils.isNotBlank(value)) {
                return value;
            }
        }
        return null;
    }
}
