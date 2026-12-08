package com.flocier.domain.agent.runtime.artifact.registry;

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
        String artifactId = StringUtils.defaultString(descriptor.getArtifactId());
        if (StringUtils.isBlank(artifactId)) {
            return "";
        }
        return "- artifact: " + artifactId
                + " | name: " + StringUtils.defaultString(descriptor.getFileName(), descriptor.getName())
                + " | type: " + type + " | size: " + size
                + " | read: " + readerFor(descriptor) + "(file_path=" + artifactId + ")";
    }

    /** 按文件名后缀给出格式读取工具；未知类型回退 text_processor。 */
    private String readerFor(ArtifactRuntimeDescriptor descriptor) {
        String name = StringUtils.defaultString(descriptor.getFileName(), descriptor.getName()).toLowerCase(java.util.Locale.ROOT);
        if (name.endsWith(".pdf")) return "pdf_reader";
        if (name.endsWith(".doc") || name.endsWith(".docx") || name.endsWith(".docm")) return "word_reader";
        if (name.endsWith(".xls") || name.endsWith(".xlsx") || name.endsWith(".xlsm")) return "excel_reader";
        if (name.endsWith(".csv") || name.endsWith(".tsv")) return "csv_processor";
        if (name.endsWith(".html") || name.endsWith(".htm")) return "html_processor";
        if (name.endsWith(".md") || name.endsWith(".markdown")) return "markdown_processor";
        if (name.endsWith(".png") || name.endsWith(".jpg") || name.endsWith(".jpeg")
                || name.endsWith(".bmp") || name.endsWith(".webp") || name.endsWith(".tif")
                || name.endsWith(".tiff") || name.endsWith(".gif")) return "image_ocr";
        String mime = StringUtils.defaultString(descriptor.getMimeType()).split(";", 2)[0]
                .trim().toLowerCase(java.util.Locale.ROOT);
        if (mime.equals("application/pdf")) return "pdf_reader";
        if (mime.contains("wordprocessingml") || mime.equals("application/msword")) return "word_reader";
        if (mime.contains("spreadsheetml") || mime.equals("application/vnd.ms-excel")) return "excel_reader";
        if (mime.equals("text/csv")) return "csv_processor";
        if (mime.equals("text/html")) return "html_processor";
        if (mime.equals("text/markdown") || mime.equals("text/x-markdown")) return "markdown_processor";
        if (mime.startsWith("image/")) return "image_ocr";
        return "text_processor";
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
