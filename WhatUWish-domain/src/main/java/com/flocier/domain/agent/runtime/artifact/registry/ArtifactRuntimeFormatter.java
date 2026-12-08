package com.flocier.domain.agent.runtime.artifact.registry;

import com.flocier.domain.agent.artifact.ArtifactAlias;
import org.apache.commons.lang3.StringUtils;
import org.springframework.stereotype.Component;

import java.util.List;

/** 只负责把 registry 元数据压缩为 LLM 可见摘要，不修改 ledger 事实。 */
@Component
public class ArtifactRuntimeFormatter {
    private static final int MAX_ITEMS_PER_TOOL_CALL = 10;
    private static final int MAX_DELIVERY_DESCRIPTION_LENGTH = 300;
    public static final String ARTIFACT_DELIMITER = "$$$";

    public String appendToolArtifactSummary(String observation, List<ArtifactRuntimeBinding> bindings) {
        String summary = formatToolArtifactSummary(bindings);
        if (StringUtils.isBlank(summary)) {
            return observation;
        }
        return StringUtils.isBlank(observation) ? "关联产物：\n" + summary : observation + "\n\n关联产物：\n" + summary;
    }

    public String formatToolArtifactSummary(List<ArtifactRuntimeBinding> bindings) {
        if (bindings == null || bindings.isEmpty()) {
            return "";
        }
        return bindings.stream().filter(ArtifactRuntimeBinding::isVisible).limit(MAX_ITEMS_PER_TOOL_CALL)
                .map(this::formatObservationLine).filter(StringUtils::isNotBlank).collect(java.util.stream.Collectors.joining("\n"));
    }

    public String formatSummaryContext(List<ArtifactRuntimeBinding> bindings) {
        if (bindings == null || bindings.isEmpty()) {
            return "";
        }
        String candidates = bindings.stream().filter(ArtifactRuntimeBinding::isDeliverableOutput)
                .map(this::formatDeliveryLine).filter(StringUtils::isNotBlank).collect(java.util.stream.Collectors.joining("\n"));
        if (StringUtils.isBlank(candidates)) {
            return "";
        }
        return "可交付产物候选：\n" + candidates
                + "\n如需交付文件，请在回复正文后单独一段以 " + ARTIFACT_DELIMITER
                + " 开头，列出工作区相对路径或唯一文件名；多个用、分隔。只列用户真正需要打开/预览的最终产物。";
    }

    /** T-10a P2-3：工作区文件以相对路径为主身份；artifactKey 不再进入模型可见摘要。 */
    private String formatObservationLine(ArtifactRuntimeBinding binding) {
        if (binding == null || binding.getDescriptor() == null) {
            return "";
        }
        ArtifactRuntimeDescriptor descriptor = binding.getDescriptor();
        String type = StringUtils.defaultString(descriptor.getArtifactType(), "file");
        String size = descriptor.getFileSize() == null ? "unknown" : String.valueOf(descriptor.getFileSize());
        String path = workspacePath(descriptor);
        if (path != null) {
            return "- file: " + path + " | type: " + type + " | size: " + size
                    + " | read: workspace_read(path=" + path + ")";
        }
        String alias = ArtifactAlias.of(descriptor.getArtifactId());
        return "- artifact: " + alias
                + " | name: " + StringUtils.defaultString(descriptor.getFileName(), descriptor.getName())
                + " | type: " + type + " | size: " + size
                + " | read: artifact_read(artifactId=" + alias + ")";
    }

    private String formatDeliveryLine(ArtifactRuntimeBinding binding) {
        if (binding == null || binding.getDescriptor() == null) {
            return "";
        }
        ArtifactRuntimeDescriptor descriptor = binding.getDescriptor();
        String identity = workspacePath(descriptor);
        if (identity == null) {
            identity = StringUtils.defaultString(descriptor.getFileName(), descriptor.getName());
        }
        return "- " + identity + " | type: " + StringUtils.defaultString(descriptor.getArtifactType(), "file")
                + " | summary: " + StringUtils.abbreviate(
                StringUtils.defaultString(descriptor.getContentSummary()), MAX_DELIVERY_DESCRIPTION_LENGTH);
    }

    private String workspacePath(ArtifactRuntimeDescriptor descriptor) {
        if (descriptor.getMetadata() == null) {
            return null;
        }
        Object value = descriptor.getMetadata().get("relativePath");
        if (value == null) {
            value = descriptor.getMetadata().get("workspacePath");
        }
        return value == null || StringUtils.isBlank(String.valueOf(value)) ? null : String.valueOf(value);
    }
}
