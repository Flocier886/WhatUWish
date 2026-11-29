package com.flocier.domain.agent.ledger.service.replay.artifact;

import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import lombok.Builder;
import lombok.Value;

import java.util.List;

/** 历史运行回放时的文本与可交付文件结果。 */
@Value
@Builder
public class ArtifactReplayResult {
    String summaryText;
    List<ArtifactLedgerEntity> fileList;
    List<String> artifactRefs;
    boolean explicitSelection;
    /** 与运行时一致的主交付 ID：交付序列的第一个产物；无产物为 null。 */
    String primaryArtifactId;
}
