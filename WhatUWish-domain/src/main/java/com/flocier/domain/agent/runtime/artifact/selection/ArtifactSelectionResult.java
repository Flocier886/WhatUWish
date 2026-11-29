package com.flocier.domain.agent.runtime.artifact.selection;

import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeBinding;

import lombok.Builder;
import lombok.Value;

import java.util.List;

/** 最终摘要文本与实际交付 artifact 的分离结果。 */
@Value
@Builder
public class ArtifactSelectionResult {
    String summaryText;
    List<String> artifactRefs;
    List<ArtifactRuntimeBinding> fileList;
    boolean explicitSelection;

    /**
     * 主交付：显式选择时取第一个被选中的产物，否则取第一个可见 output；
     * fileList 已由解析器按此规则排序，因此统一取首项。无产物返回 null。
     */
    public String primaryArtifactId() {
        if (fileList == null || fileList.isEmpty()) {
            return null;
        }
        ArtifactRuntimeBinding first = fileList.get(0);
        if (first == null || first.getDescriptor() == null) {
            return null;
        }
        return first.getDescriptor().getArtifactId();
    }
}
