package com.flocier.domain.agent.runtime.event;

import java.util.List;
import lombok.Getter;

/** Run 正常完成事件的受控展示数据。 */
@Getter
public final class RunCompletedPayload implements RuntimeEventPayload {

    private final String status;
    private final String summary;
    private final List<String> artifactIds;
    private final String artifactSelection;
    /** 运行时权威的主交付 ID；无可见产物时为 null。 */
    private final String primaryArtifactId;

    public RunCompletedPayload(String status, String summary, List<String> artifactIds, String artifactSelection) {
        this(status, summary, artifactIds, artifactSelection, null);
    }

    public RunCompletedPayload(String status, String summary, List<String> artifactIds, String artifactSelection,
                               String primaryArtifactId) {
        this.status = status;
        this.summary = summary;
        this.artifactIds = artifactIds;
        this.artifactSelection = artifactSelection;
        this.primaryArtifactId = primaryArtifactId;
    }
}
