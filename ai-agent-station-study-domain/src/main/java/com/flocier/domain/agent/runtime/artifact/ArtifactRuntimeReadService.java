package com.flocier.domain.agent.runtime.artifact;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.ledger.service.LedgerQueryService;
import lombok.RequiredArgsConstructor;
import org.apache.commons.lang3.StringUtils;
import org.springframework.stereotype.Service;

import java.util.List;

/**
 * 统一解析当前/历史 artifact 引用。真正的文件字节仍由 Python artifact_read 或后续 storage gateway 按需读取。
 */
@Service
@RequiredArgsConstructor
public class ArtifactRuntimeReadService {
    private final LedgerQueryService ledgerQueryService;
    private final ArtifactStorageGateway artifactStorageGateway;

    public ArtifactRuntimeReadReference resolveCurrent(AgentContext context, String artifactKey) {
        if (context == null) {
            return null;
        }
        ArtifactRuntimeBinding binding = context.requireArtifactRuntimeRegistry().findByArtifactKey(artifactKey);
        if (binding == null || !binding.isVisible()) {
            return null;
        }
        ArtifactRuntimeDescriptor descriptor = binding.getDescriptor();
        return ArtifactRuntimeReadReference.builder()
                .artifactKey(binding.artifactKey()).artifactId(descriptor.getArtifactId())
                .storageKey(descriptor.getStorageKey()).storageRef(descriptor.getStorageRef())
                .fileName(descriptor.getFileName()).mimeType(descriptor.getMimeType()).fileSize(descriptor.getFileSize()).build();
    }

    public ArtifactRuntimeReadReference resolveHistorical(String runId, String artifactKeyOrStorageKey) {
        if (StringUtils.isBlank(runId) || StringUtils.isBlank(artifactKeyOrStorageKey)) {
            return null;
        }
        List<ArtifactLedgerEntity> artifacts = ledgerQueryService.queryRunView(runId)
                .map(view -> view.getArtifacts()).orElse(List.of());
        return artifacts.stream().filter(this::isReadable)
                .filter(item -> artifactKey(item).equals(artifactKeyOrStorageKey)
                        || artifactKeyOrStorageKey.equals(item.getStorageKey()))
                .findFirst().map(this::toReference).orElse(null);
    }

    public ArtifactStorageReadResult readCurrent(AgentContext context, String artifactKey) {
        ArtifactRuntimeReadReference reference = resolveCurrent(context, artifactKey);
        return read(reference, context);
    }

    public ArtifactStorageReadResult readHistorical(String runId, String artifactKeyOrStorageKey) {
        ArtifactRuntimeReadReference reference = resolveHistorical(runId, artifactKeyOrStorageKey);
        return read(reference, null);
    }

    private ArtifactStorageReadResult read(ArtifactRuntimeReadReference reference, AgentContext context) {
        if (reference == null) {
            return ArtifactStorageReadResult.failure("artifact_not_found", "Artifact is not registered, readable, or available.");
        }
        return artifactStorageGateway.read(reference, context);
    }

    private boolean isReadable(ArtifactLedgerEntity item) {
        return item != null && !Integer.valueOf(1).equals(item.getDeleted())
                && !"llm_response".equals(item.getArtifactType())
                && !"tool_result".equals(item.getArtifactType())
                && !"inline_summary".equals(item.getStorageType());
    }

    private ArtifactRuntimeReadReference toReference(ArtifactLedgerEntity item) {
        return ArtifactRuntimeReadReference.builder()
                .artifactKey(artifactKey(item)).artifactId(item.getArtifactId()).storageKey(item.getStorageKey())
                .storageRef(item.getStorageRef()).fileName(item.getFileName()).mimeType(item.getMimeType())
                .fileSize(item.getFileSize()).build();
    }

    private String artifactKey(ArtifactLedgerEntity item) {
        return StringUtils.defaultString(item.getToolCallId()) + "::" + StringUtils.defaultString(item.getArtifactId());
    }
}
