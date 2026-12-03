package com.flocier.domain.agent.artifact.view;

import com.flocier.domain.agent.artifact.content.ArtifactPreviewDescriptor;
import lombok.Builder;
import lombok.Getter;

/**
 * 产物卡片与查看器共用的受控视图模型。
 *
 * <p>它只投影用户可判断的信息：访问态、预览能力、来源与主交付；
 * 不包含 {@code storageKey/storageRef/downloadUrl/previewUrl} 或宿主机路径。</p>
 */
@Getter
@Builder
public final class ArtifactViewV1 {
    public static final String SCHEMA_VERSION = "v1";

    @Builder.Default
    private final String schemaVersion = SCHEMA_VERSION;
    private final String artifactId;
    private final String reference;
    /** 所属 Run；图片工作台产物为执行 ID。新增可选字段，旧事件缺省为 null。 */
    private final String runId;
    /** 产物登记的会话；旧回放可能缺省。新增可选字段。 */
    private final String sessionId;
    /** 账本原始文件名；新增可选字段。 */
    private final String originFileName;
    /** 产物创建时间（ISO-8601）；新增可选字段，避免事件 fastjson 序列化 JSR-310 差异。 */
    private final String createdAt;
    private final String name;
    private final String artifactType;
    private final String mimeType;
    private final Long size;
    private final String summary;
    private final String visibility;
    /** null 表示实时阶段尚不可知；回放可确定时写布尔。 */
    private final Boolean primary;
    private final String relativePath;
    private final ArtifactViewAccess access;
    private final ArtifactPreviewDescriptor preview;
    private final ArtifactViewCapabilities capabilities;
    private final ArtifactViewProvenance provenance;
}
