package com.flocier.domain.agent.artifact.view;

import com.flocier.domain.agent.artifact.content.ArtifactPreviewDescriptor;
import lombok.Builder;
import lombok.Getter;

import java.util.List;

/**
 * 产物卡片与查看器共用的受控视图模型。
 *
 * <p>它只投影用户可判断的信息：访问态、预览能力、来源与主交付；
 * 不包含 {@code storageKey/storageRef/downloadUrl/previewUrl} 或宿主机路径。</p>
 */
@Getter
@Builder(toBuilder = true)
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
    /**
     * T-20261213-165：预览不可用的受控原因。仅在 access 为 AVAILABLE、preview 为 null、
     * 格式已识别且内容超过该 kind 预览上限时出现；旧事件/旧 DTO 缺省为 null。
     * 不含 storageKey/路径/size 之外的内部定位信息。
     */
    private final PreviewUnavailable previewUnavailable;
    private final ArtifactViewCapabilities capabilities;
    private final ArtifactViewProvenance provenance;
    /**
     * T-20261212-145：版本总数（含当前版本）。旧事件/旧 DTO 为 null；
     * 没有历史快照的旧产物为 1，不报错。
     */
    private final Integer versionCount;
    /** 当前版本服务端句柄；hash 不可用时为 null。不得等于 storageKey。 */
    private final String currentVersionId;
    /** 最旧→最新、当前最后；不可用时为 null，前端据此隐藏版本入口。 */
    private final List<ArtifactVersionView> versions;

    /**
     * 预览不可用的受控原因；目前唯一取值 {@link #OVERSIZE}。
     * 只携带用户可判断的字节数与上限，不暴露存储定位。
     */
    @Getter
    @Builder(toBuilder = true)
    public static final class PreviewUnavailable {
        public static final String OVERSIZE = "OVERSIZE";

        private final String reason;
        private final Long size;
        private final Long limit;

        public static PreviewUnavailable oversize(long size, long limit) {
            return PreviewUnavailable.builder()
                    .reason(OVERSIZE)
                    .size(size)
                    .limit(limit)
                    .build();
        }
    }
}
