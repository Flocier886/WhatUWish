package com.flocier.domain.agent.runtime.artifact.selection;

import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeBinding;
import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeDescriptor;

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
     * 主交付：显式选择时尊重第一个被选中的产物；否则优先用户可交付的报告/文档/图片/表格，
     * 研究来源包不得抢占主产物。没有用户交付物时返回 null，不默认最后一个/第一个。
     */
    public String primaryArtifactId() {
        if (fileList == null || fileList.isEmpty()) {
            return null;
        }
        if (explicitSelection) {
            return artifactId(fileList.get(0));
        }
        ArtifactRuntimeBinding best = null;
        int bestScore = -1;
        for (ArtifactRuntimeBinding binding : fileList) {
            if (binding == null || binding.getDescriptor() == null || !binding.isDeliverableOutput()) {
                continue;
            }
            if (isResearchMaterial(binding.getDescriptor())) {
                continue;
            }
            int score = deliverableScore(binding.getDescriptor());
            if (score > bestScore) {
                best = binding;
                bestScore = score;
            }
        }
        return artifactId(best);
    }

    private String artifactId(ArtifactRuntimeBinding binding) {
        return binding == null || binding.getDescriptor() == null
                ? null : binding.getDescriptor().getArtifactId();
    }

    private boolean isResearchMaterial(ArtifactRuntimeDescriptor descriptor) {
        String type = lower(descriptor.getArtifactType());
        String source = lower(descriptor.getSourceName());
        return "research_source_package".equals(type) || "deep_search_tool".equals(source)
                || "source".equals(lower(descriptor.getArtifactRole()));
    }

    private int deliverableScore(ArtifactRuntimeDescriptor descriptor) {
        String type = lower(descriptor.getArtifactType());
        String source = lower(descriptor.getSourceName());
        String fileName = lower(descriptor.getFileName());
        String mime = lower(descriptor.getMimeType());
        // 只按产物类型/来源识别报告；文件名可含 "report" 的输入材料不得抢占主交付。
        if (type.contains("report") || "report_tool".equals(source)) return 100;
        if (type.contains("image") || mime.startsWith("image/")) return 90;
        if (type.contains("slide") || type.contains("ppt") || fileName.endsWith(".html")) return 85;
        if (type.contains("document") || type.contains("doc") || type.contains("file")) return 80;
        if (type.contains("table") || type.contains("excel") || mime.contains("csv")
                || mime.contains("spreadsheet")) return 75;
        if (type.contains("canvas")) return 70;
        return 10;
    }

    private String lower(String value) {
        return value == null ? "" : value.toLowerCase(java.util.Locale.ROOT);
    }
}
