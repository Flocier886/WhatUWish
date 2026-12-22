package com.flocier.domain.agent.artifact.view;

import lombok.Builder;
import lombok.Getter;

/**
 * 产物单个版本的受控投影（T-20261212-145）。
 *
 * <p>只包含用户可判断的版本信息：服务端稳定句柄、序号、时间、大小、当前标记；
 * <b>不包含</b> {@code storageKey/storageRef/hash/对象地址/宿主路径}。
 * {@code sourceToolName} 来自已有展示安全来源（当前版本 {@code sourceName} 或历史快照写入的
 * {@code sourceName}）；旧快照未记录时为 null。</p>
 */
@Getter
@Builder
public final class ArtifactVersionView {
    /** 服务端稳定句柄，如 {@code ver-<versionNo>-<hash12>} / {@code ver-cur-<hash12>}；绝不等于 storageKey。 */
    private final String versionId;
    /** 持久化单调版本号（旧数据从 1 起回退），最旧→最新、当前版本为最后一个。 */
    private final Integer index;
    /** 该版本成为当前版本的时间（ISO-8601）；无法确定时为 null。 */
    private final String createdAt;
    private final Long size;
    /** 展示安全的来源工具名（sourceName）；历史快照写入后与当前版本同源，旧快照为 null。 */
    private final String sourceToolName;
    private final boolean current;
}
