package com.flocier.application.agent.artifact;

import com.flocier.domain.agent.runtime.artifact.content.ArtifactAccessSubject;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactContentAccessService;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactDeliveryFile;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import lombok.RequiredArgsConstructor;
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

    public ArtifactContentAccessService.ArtifactDownload download(String runId, String artifactId) {
        return artifactContentAccessService.download(runId, artifactId, currentSubject());
    }

    private ArtifactAccessSubject currentSubject() {
        AuthenticatedUser user = UserRequestContext.require();
        return ArtifactAccessSubject.authenticated(user.getUserId(), user.getRole());
    }
}
