package com.flocier.domain.agent.execute.model;

import com.flocier.domain.agent.runtime.artifact.selection.ArtifactSelectionResult;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;

/**
 * ReAct 运行结束时的终答投影。
 *
 * <p>只承载两类终态：{@code summary}（终答内容与可交付 artifact）与 {@code complete}（完成标识）。
 * 不再包含旧 auto 策略的分析、执行、监督阶段语义。</p>
 */
@Data
@Builder
@AllArgsConstructor
@NoArgsConstructor
public class ReactExecuteResultEntity {

    /** 终态类型：summary（终答）、complete（完成标识）。 */
    private String type;

    /** 子类型标识，供前端细粒度展示。 */
    private String subType;

    /** 旧 auto 策略遗留字段；ReAct 终答中恒为 null。 */
    private Integer step;

    /** 数据内容 */
    private String content;

    /** 是否完成 */
    private Boolean completed;

    /** 时间戳 */
    private Long timestamp;

    /** 会话ID */
    private String sessionId;

    /** 与文本总结分离的已选可交付 artifact。 */
    private List<ArtifactDeliveryFileEntity> fileList;

    /** 与 {@link #fileList} 对应的稳定 artifactKey。 */
    private List<String> artifactRefs;

    /**
     * 创建总结阶段结果
     */
    public static ReactExecuteResultEntity createSummaryResult(String content, String sessionId) {
        return ReactExecuteResultEntity.builder()
                .type("summary")
                .step(null)
                .content(content)
                .completed(true)
                .timestamp(System.currentTimeMillis())
                .sessionId(sessionId)
                .build();
    }

    public static ReactExecuteResultEntity createSummaryResult(String content,
                                                               String sessionId,
                                                               List<ArtifactDeliveryFileEntity> fileList,
                                                               List<String> artifactRefs) {
        return ReactExecuteResultEntity.builder()
                .type("summary")
                .step(null)
                .content(content)
                .completed(true)
                .timestamp(System.currentTimeMillis())
                .sessionId(sessionId)
                .fileList(fileList == null ? List.of() : List.copyOf(fileList))
                .artifactRefs(artifactRefs == null ? List.of() : List.copyOf(artifactRefs))
                .build();
    }

    public static ReactExecuteResultEntity createSummaryResult(String content,
                                                               String sessionId,
                                                               ArtifactSelectionResult selection) {
        if (selection == null) {
            return createSummaryResult(content, sessionId, List.of(), List.of());
        }
        List<ArtifactDeliveryFileEntity> files = selection.getFileList().stream()
                .map(ArtifactDeliveryFileEntity::from)
                .filter(java.util.Objects::nonNull)
                .toList();
        return createSummaryResult(content, sessionId, files, selection.getArtifactRefs());
    }

    /**
     * 创建完成标识
     */
    public static ReactExecuteResultEntity createCompleteResult(String sessionId) {
        return ReactExecuteResultEntity.builder()
                .type("complete")
                .step(null)
                .content("执行完成")
                .completed(true)
                .timestamp(System.currentTimeMillis())
                .sessionId(sessionId)
                .build();
    }

}
