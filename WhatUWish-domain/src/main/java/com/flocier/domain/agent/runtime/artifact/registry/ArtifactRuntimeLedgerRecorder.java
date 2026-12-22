package com.flocier.domain.agent.runtime.artifact.registry;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.artifact.lifecycle.ArtifactIdentity;
import com.flocier.domain.agent.runtime.artifact.lifecycle.ArtifactLifecycleResult;
import com.flocier.domain.agent.runtime.artifact.lifecycle.ArtifactLifecycleService;
import com.flocier.domain.agent.runtime.artifact.lifecycle.ArtifactRegistrationCommand;
import com.flocier.domain.agent.runtime.event.RuntimeEventMapper;
import com.flocier.domain.agent.runtime.event.RuntimeEventPublisher;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.ToolInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.service.LedgerRecordingService;
import lombok.extern.slf4j.Slf4j;
import org.apache.commons.lang3.StringUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** 将已登记的 runtime binding 写入 artifact ledger，绝不重新解析工具 payload。 */
@Slf4j
@Component
public class ArtifactRuntimeLedgerRecorder {
    private final ArtifactLifecycleService lifecycle;
    private final RuntimeEventMapper runtimeEventMapper;
    private final RuntimeEventPublisher runtimeEventPublisher;

    /** 保持已有直接构造测试和旧调用的兼容性。 */
    public ArtifactRuntimeLedgerRecorder(LedgerRecordingService ledgerRecordingService) {
        this(ledgerRecordingService, new RuntimeEventMapper(), RuntimeEventPublisher.noop());
    }

    public ArtifactRuntimeLedgerRecorder(LedgerRecordingService ledgerRecordingService,
                                         RuntimeEventMapper runtimeEventMapper,
                                         RuntimeEventPublisher runtimeEventPublisher) {
        this(new ArtifactLifecycleService(ledgerRecordingService), runtimeEventMapper, runtimeEventPublisher);
    }

    @Autowired
    public ArtifactRuntimeLedgerRecorder(ArtifactLifecycleService lifecycle,
                                         RuntimeEventMapper runtimeEventMapper,
                                         RuntimeEventPublisher runtimeEventPublisher) {
        this.lifecycle = lifecycle;
        this.runtimeEventMapper = runtimeEventMapper;
        this.runtimeEventPublisher = runtimeEventPublisher;
    }

    /** 供 ArtifactRuntimeRegistrationService 复用同一生命周期（兼容旧构造路径）。 */
    public ArtifactLifecycleService lifecycle() {
        return lifecycle;
    }

    public List<ArtifactLedgerEntity> recordToolArtifacts(AgentContext context,
                                                           ToolInvokeRequest request,
                                                           ToolExecutionResult result,
                                                           ToolInvocationLedgerEntity toolInvocation) {
        if (context == null || toolInvocation == null || lifecycle == null) {
            return List.of();
        }
        List<ArtifactLedgerEntity> recorded = new ArrayList<>();
        try {
            List<ArtifactRuntimeBinding> bindings = context.requireArtifactRuntimeRegistry()
                    .findByToolCallId(toolInvocation.getToolCallId());
            for (ArtifactRuntimeBinding binding : bindings) {
                if (binding == null || binding.getDescriptor() == null || binding.getSource() == null) {
                    continue;
                }
                ArtifactLifecycleResult lifecycleResult = lifecycle.register(
                        command(toolInvocation, binding));
                if (lifecycleResult.getEntity() == null) {
                    continue;
                }
                recorded.add(lifecycleResult.getEntity());
                // D1=B：只有首建发 ARTIFACT_CREATED；同 ID 版本更新不发现场事件。
                if (lifecycleResult.isCreated()) {
                    publishSafely(lifecycleResult.getEntity(), context, toolInvocation.getStepNo());
                }
            }
        } catch (Exception e) {
            log.warn("runtime artifact record skipped, toolInvocationId={}, toolCallId={}, errorType={}",
                    toolInvocation.getToolInvocationId(), toolInvocation.getToolCallId(),
                    e.getClass().getSimpleName());
        }
        return List.copyOf(recorded);
    }

    private ArtifactRegistrationCommand command(ToolInvocationLedgerEntity toolInvocation,
                                                 ArtifactRuntimeBinding binding) {
        ArtifactRuntimeSource source = binding.getSource();
        ArtifactRuntimeDescriptor descriptor = binding.getDescriptor();
        Map<String, Object> ext = new LinkedHashMap<>();
        ext.put("runtimeRegistry", "ArtifactRuntimeRegistry");
        ext.put("artifactKey", binding.artifactKey());
        ext.put("toolName", toolInvocation.getToolName());
        ext.put("metadata", descriptor.getMetadata());
        return ArtifactRegistrationCommand.builder()
                .runId(firstNonBlank(toolInvocation.getRunId(), source.getRunId()))
                .sessionId(firstNonBlank(toolInvocation.getSessionId(), source.getSessionId()))
                .requestId(firstNonBlank(toolInvocation.getRequestId(), source.getRequestId()))
                .traceId(firstNonBlank(toolInvocation.getTraceId(), source.getTraceId()))
                .toolInvocationId(toolInvocation.getToolInvocationId())
                .toolCallId(firstNonBlank(toolInvocation.getToolCallId(), source.getToolCallId()))
                .sourceType(firstNonBlank(descriptor.getSourceType(), "tool_output"))
                .sourceId(firstNonBlank(descriptor.getSourceId(), toolInvocation.getToolInvocationId()))
                .sourceName(firstNonBlank(descriptor.getSourceName(), source.getToolName(),
                        toolInvocation.getToolName()))
                .artifactRole(firstNonBlank(descriptor.getArtifactRole(), "output"))
                .visibility(firstNonBlank(descriptor.getVisibility(), "visible"))
                .artifactType(firstNonBlank(descriptor.getArtifactType(), "file"))
                .artifactName(firstNonBlank(descriptor.getName(), descriptor.getFileName()))
                .fileName(firstNonBlank(descriptor.getFileName(), descriptor.getName()))
                .storageType(firstNonBlank(descriptor.getStorageType(), "file_ref"))
                .storageRef(descriptor.getStorageRef())
                .storageKey(descriptor.getStorageKey())
                .downloadUrl(descriptor.getDownloadUrl())
                .previewUrl(descriptor.getPreviewUrl())
                .contentSummary(descriptor.getContentSummary())
                .mimeType(descriptor.getMimeType())
                .fileSize(descriptor.getFileSize())
                .size(descriptor.getFileSize())
                .fileHash(descriptor.getFileHash())
                .relativePath(ArtifactIdentity.relativePathFrom(descriptor, source))
                .descriptorArtifactId(descriptor.getArtifactId())
                .metadata(descriptor.getMetadata() == null ? Map.of() : descriptor.getMetadata())
                .ext(ext)
                .build();
    }

    private void publishSafely(ArtifactLedgerEntity entity, AgentContext context, Integer stepNo) {
        String agentId = context == null ? null : context.getAttribute("agentId");
        try {
            runtimeEventPublisher.publish(runtimeEventMapper.artifactCreated(entity, agentId, stepNo));
        } catch (Exception e) {
            log.warn("runtime artifact event publish skipped, artifactId={}, errorType={}",
                    entity.getArtifactId(), e.getClass().getSimpleName());
        }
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
