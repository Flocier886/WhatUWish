package com.flocier.application.agent.artifact;

import com.flocier.domain.agent.artifact.content.ArtifactAccessSubject;
import com.flocier.domain.agent.artifact.content.ArtifactContentAccessService;
import com.flocier.domain.agent.artifact.content.ArtifactDeliveryFile;
import com.flocier.domain.agent.artifact.content.ArtifactDeliveryFileMapper;
import com.flocier.domain.agent.artifact.version.ArtifactVersionHistory;
import com.flocier.domain.agent.artifact.view.ArtifactVersionListView;
import com.flocier.domain.agent.artifact.view.ArtifactViewFactory;
import com.flocier.domain.agent.artifact.view.ArtifactViewV1;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.types.artifact.model.ArtifactAccessState;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import lombok.RequiredArgsConstructor;
import org.apache.commons.lang3.StringUtils;
import org.springframework.stereotype.Service;

/**
 * Trigger 的文件访问编排入口：主体来自当前登录用户，
 * 归属由 domain 通过 run → session → user 解析，客户端不能指定。
 */
@Service
@RequiredArgsConstructor
public class ArtifactContentApplicationService {
    private final ArtifactContentAccessService artifactContentAccessService;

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

    /** 恢复后返回最新 {@link ArtifactViewV1}，由前端直接刷新；不发布共享事件（见 handoff 延期项）。 */
    public ArtifactViewV1 restoreVersion(String runId, String artifactId, String versionId) {
        ArtifactAccessSubject subject = currentSubject();
        ArtifactLedgerEntity artifact = artifactContentAccessService.restoreVersion(runId, artifactId, versionId, subject);
        // 恢复后按当前内容重新探测可用性，避免直接把存储缺失投影成 AVAILABLE。
        ArtifactDeliveryFile delivery = artifactContentAccessService.metadata(runId, artifactId, subject);
        ArtifactDeliveryFile effective = delivery == null
                ? ArtifactDeliveryFileMapper.fromLedger(artifact, ArtifactAccessState.UNAVAILABLE, false)
                : delivery;
        String reference = StringUtils.firstNonBlank(artifact.getSourceId(), artifact.getArtifactId());
        ArtifactViewV1 view = ArtifactViewFactory.fromLive(artifact, effective, reference);
        return ArtifactViewFactory.withVersionHistory(view, ArtifactVersionHistory.from(artifact));
    }

    private ArtifactAccessSubject currentSubject() {
        AuthenticatedUser user = UserRequestContext.require();
        return ArtifactAccessSubject.authenticated(user.getUserId(), user.getRole());
    }
}
