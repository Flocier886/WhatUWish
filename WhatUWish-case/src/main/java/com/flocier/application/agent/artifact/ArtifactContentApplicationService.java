package com.flocier.application.agent.artifact;

import com.flocier.domain.agent.artifact.content.ArtifactAccessSubject;
import com.flocier.domain.agent.artifact.content.ArtifactContentAccessService;
import com.flocier.domain.agent.artifact.content.ArtifactDeliveryFile;
import com.flocier.domain.agent.artifact.content.ArtifactDeliveryFileMapper;
import com.flocier.domain.agent.artifact.version.ArtifactVersionHistory;
import com.flocier.domain.agent.artifact.view.ArtifactVersionListView;
import com.flocier.domain.agent.artifact.view.ArtifactViewFactory;
import com.flocier.domain.agent.artifact.view.ArtifactViewV1;
import com.flocier.domain.agent.ledger.adapter.repository.IToolInvocationLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.ToolInvocationLedgerEntity;
import com.flocier.types.artifact.model.ArtifactAccessState;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import lombok.RequiredArgsConstructor;
import org.apache.commons.lang3.StringUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/**
 * Trigger 的文件访问编排入口：主体来自当前登录用户，
 * 归属由 domain 通过 run → session → user 解析，客户端不能指定。
 */
@Service
@RequiredArgsConstructor
public class ArtifactContentApplicationService {
    private final ArtifactContentAccessService artifactContentAccessService;

    /** 稳定步骤号来源：工具调用账本；单测直接构造时允许缺失并保持 null。 */
    @Autowired(required = false)
    private IToolInvocationLedgerRepository toolInvocationLedgerRepository;

    public ArtifactDeliveryFile metadata(String runId, String artifactId) {
        return artifactContentAccessService.metadata(runId, artifactId, currentSubject());
    }

    public ArtifactContentAccessService.ArtifactPreview preview(String runId, String artifactId) {
        return artifactContentAccessService.preview(runId, artifactId, currentSubject());
    }

    public ArtifactContentAccessService.ArtifactPreview preview(String runId, String artifactId,
                                                                 long offset, long length) {
        return artifactContentAccessService.preview(runId, artifactId, currentSubject(), offset, length);
    }

    public ArtifactContentAccessService.ArtifactDownload download(String runId, String artifactId) {
        return artifactContentAccessService.download(runId, artifactId, currentSubject());
    }

    public ArtifactContentAccessService.ArtifactDownload download(String runId, String artifactId,
                                                                  long offset, long length) {
        return artifactContentAccessService.download(runId, artifactId, currentSubject(), offset, length);
    }

    /** T-20261212-145：版本列表（不含 storageKey）。 */
    public ArtifactVersionListView versions(String runId, String artifactId) {
        return artifactContentAccessService.versions(runId, artifactId, currentSubject());
    }

    public ArtifactContentAccessService.ArtifactPreview previewVersion(String runId, String artifactId,
                                                                        String versionId) {
        return artifactContentAccessService.previewVersion(runId, artifactId, versionId, currentSubject());
    }

    public ArtifactContentAccessService.ArtifactPreview previewVersion(String runId, String artifactId,
                                                                        String versionId,
                                                                        long offset, long length) {
        return artifactContentAccessService.previewVersion(runId, artifactId, versionId, currentSubject(),
                offset, length);
    }

    public ArtifactContentAccessService.ArtifactDownload downloadVersion(String runId, String artifactId,
                                                                          String versionId) {
        return artifactContentAccessService.downloadVersion(runId, artifactId, versionId, currentSubject());
    }

    public ArtifactContentAccessService.ArtifactDownload downloadVersion(String runId, String artifactId,
                                                                          String versionId,
                                                                          long offset, long length) {
        return artifactContentAccessService.downloadVersion(runId, artifactId, versionId, currentSubject(),
                offset, length);
    }

    /**
     * 恢复后返回最新 {@link ArtifactViewV1}，由前端直接刷新；不发布共享事件（见 handoff 延期项）。
     * 响应中的 {@code provenance.toolCallId/sourceName} 是目标历史内容的原始产生调用/来源工具，
     * 不是本次恢复动作的 ID；恢复动作不创造新 toolCallId。目标快照缺失这些字段时保持 {@code null}，
     * 不回填当前版本的工具调用或来源工具名。
     */
    public ArtifactViewV1 restoreVersion(String runId, String artifactId, String versionId) {
        ArtifactAccessSubject subject = currentSubject();
        ArtifactLedgerEntity artifact = artifactContentAccessService.restoreVersion(runId, artifactId, versionId, subject);
        // 恢复后按当前内容重新探测可用性，避免直接把存储缺失投影成 AVAILABLE。
        ArtifactDeliveryFile delivery = artifactContentAccessService.metadata(runId, artifactId, subject);
        ArtifactDeliveryFile effective = delivery == null
                ? ArtifactDeliveryFileMapper.fromLedger(artifact, ArtifactAccessState.UNAVAILABLE, false)
                : delivery;
        String reference = StringUtils.firstNonBlank(artifact.getSourceId(), artifact.getArtifactId());
        ArtifactViewV1 view = ArtifactViewFactory.fromLive(artifact, effective, reference, null,
                stepNo(artifact));
        return ArtifactViewFactory.withVersionHistory(view, ArtifactVersionHistory.from(artifact));
    }

    /** 只从持久化工具调用事实读取 stepNo；缺失或读取失败保持 null。 */
    private Integer stepNo(ArtifactLedgerEntity artifact) {
        if (artifact == null || toolInvocationLedgerRepository == null
                || StringUtils.isBlank(artifact.getToolInvocationId())
                || StringUtils.isBlank(artifact.getRunId())) {
            return null;
        }
        try {
            return toolInvocationLedgerRepository.findByRunId(artifact.getRunId()).stream()
                    .filter(item -> item != null && artifact.getToolInvocationId().equals(item.getToolInvocationId()))
                    .map(ToolInvocationLedgerEntity::getStepNo)
                    .filter(java.util.Objects::nonNull)
                    .findFirst().orElse(null);
        } catch (RuntimeException ignored) {
            return null;
        }
    }

    private ArtifactAccessSubject currentSubject() {
        AuthenticatedUser user = UserRequestContext.require();
        return ArtifactAccessSubject.authenticated(user.getUserId(), user.getRole());
    }
}
