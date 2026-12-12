package com.flocier.domain.agent.artifact.view;

import lombok.Builder;
import lombok.Getter;

/**
 * 产物单个版本的受控投影（T-20261212-145）。
 *
 * <p>只包含用户可判断的版本信息：服务端稳定句柄、序号、时间、大小、当前标记；
 * <b>不包含</b> {@code storageKey/storageRef/hash/对象地址/宿主路径}。
 * {@code sourceToolName} 仅在已有展示安全来源（如当前版本的 {@code sourceName}）时给出。</p>
 */
@Getter
@Builder
public final class ArtifactVersionView {
    /** 服务端稳定句柄，如 {@code ver-1-<hash12>} / {@code ver-cur-<hash12>}；绝不等于 storageKey。 */
    private final String versionId;
    /** 1 基版本序号，按最旧→最新排列，当前版本为最后一个。 */
    private final Integer index;
    /** 该版本成为当前版本的时间（ISO-8601）；无法确定时为 null。 */
    private final String createdAt;
    private final Long size;
    /** 仅当前版本可带上已在既有 View 中暴露的 sourceName；历史快照没有安全工具名。 */
    private final String sourceToolName;
    private final boolean current;
}
