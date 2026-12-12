package com.flocier.domain.agent.artifact.view;

import lombok.Builder;
import lombok.Getter;

import java.util.List;

/**
 * 版本列表端点响应（T-20261212-145）：与 {@link ArtifactViewV1} 的版本字段同源。
 * 不含 {@code storageKey/storageRef/hash}。
 */
@Getter
@Builder
public final class ArtifactVersionListView {
    private final String artifactId;
    /** 当前版本句柄；当前版本 hash 不可用时为 null。 */
    private final String currentVersionId;
    /** 含当前版本的版本总数（旧产物无历史时为 1）。 */
    private final int versionCount;
    /** 最旧→最新，当前最后；当前版本不可识别时为 null（不失败）。 */
    private final List<ArtifactVersionView> versions;
}
