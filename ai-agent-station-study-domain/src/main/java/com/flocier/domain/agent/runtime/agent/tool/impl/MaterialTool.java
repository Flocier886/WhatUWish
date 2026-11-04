package com.flocier.domain.agent.runtime.agent.tool.impl;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.BaseTool;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.ToolResultPayload;
import com.flocier.domain.agent.runtime.file.MaterialFileAccessResolver;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactContentLocator;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactContentRemover;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactContentWriteRequest;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactContentWriter;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactObjectKeyBuilder;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactStoredContent;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactPreviewDescriptor;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactPreviewPolicy;

import java.security.MessageDigest;
import java.util.ArrayList;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/** 在当前会话工作区执行材料工具，并登记本轮生成的文件。 */
public class MaterialTool implements BaseTool {
    private static final Logger log = LoggerFactory.getLogger(MaterialTool.class);
    private static final java.util.Set<String> NAMES = java.util.Set.of("pdf_reader", "pdf_structure", "citation_extractor",
            "word_reader", "excel_reader", "csv_processor", "html_processor", "markdown_processor", "text_processor",
            "image_ocr", "data_clean", "data_merge", "data_transform", "data_aggregate", "data_validate", "sql_query");

    public static boolean isMaterialName(String name) { return NAMES.contains(name); }
    private final String name;
    private final String description;
    private final Object params;
    private final String pythonService;
    private final PythonToolClient client;
    private final MaterialFileAccessResolver access;
    private final ArtifactContentWriter writer;
    private final ArtifactContentRemover remover;
    private final String writeStorageType;
    private final ArtifactObjectKeyBuilder keys;

    public MaterialTool(String name, String description, Object params, String pythonService,
                        PythonToolClient client, MaterialFileAccessResolver access, ArtifactContentWriter writer,
                        ArtifactContentRemover remover, String writeStorageType, String writePrefix) {
        this.name = name;
        this.description = description;
        this.params = params;
        this.pythonService = pythonService;
        this.client = client;
        this.access = access;
        this.writer = writer;
        this.remover = remover;
        this.writeStorageType = writeStorageType;
        this.keys = new ArtifactObjectKeyBuilder(writePrefix);
    }

    @Override public String name() { return name; }
    @Override public String description() { return description; }
    @Override public Object params() { return params; }

    @Override public Object execute(Object input, AgentContext context) {
        if (!(input instanceof ToolInvokeRequest request))
            return ToolResultPayload.failure("material_invalid_request", "材料工具调用参数无效", "材料工具调用参数无效");
        try {
            MaterialFileAccessResolver.Prepared prepared = access.prepare(context, name, request.getArguments());
            PythonToolResponseEntity response = client.executeMaterial(pythonService, name, request, context, prepared);
            ensureNotInterrupted();
            if (response == null || (!response.isSuccess() && !"code_execution".equals(name))) {
                String message = response == null || response.getErrorMessage() == null
                        ? "材料处理未返回结果" : response.getErrorMessage();
                return ToolResultPayload.failure(response == null || response.getErrorCode() == null
                        ? "material_failed" : response.getErrorCode(), message, message);
            }
            List<Map<String, Object>> artifacts = new ArrayList<>(response.getArtifacts() == null
                    ? List.of() : response.getArtifacts());
            if (!artifacts.isEmpty()) throw new IllegalStateException("材料服务返回了不受支持的直接产物");
            if (response.getMaterialOutputs() != null && !response.getMaterialOutputs().isEmpty()) {
                try {
                    for (Map<String, Object> output : response.getMaterialOutputs()) {
                        ensureNotInterrupted();
                        artifacts.add(persistWorkspaceOutput(output, prepared.workspaceRoot()));
                    }
                    ensureNotInterrupted();
                } catch (Exception failure) {
                    // 批量产物只要有一个落盘失败，回收本次已写入但未登记的对象。
                    for (Map<String, Object> artifact : artifacts) {
                        try { remover.remove(new ArtifactContentLocator(writeStorageType,
                                String.valueOf(artifact.get("storageKey")), null)); }
                        catch (Exception cleanup) { failure.addSuppressed(cleanup); }
                    }
                    throw failure;
                }
            }
            return ToolResultPayload.builder()
                    .success(response.isSuccess())
                    .status(response.getStatus() == null ? (response.isSuccess() ? "success" : "failed") : response.getStatus())
                    .errorCode(response.getErrorCode())
                    .errorMessage(response.getErrorMessage())
                    .toolResult(response.getOutput())
                    .llmObservation(response.getLlmObservation())
                    .structuredOutput(response.getStructured() == null ? Map.of() : new LinkedHashMap<>(response.getStructured()))
                    .ledgerFacts(response.getLedgerFacts() == null ? List.of() : response.getLedgerFacts())
                    .artifactDescriptors(artifacts)
                    .artifactRefs(artifacts.stream()
                            .map(item -> String.valueOf(item.get("artifactId"))).toList())
                    .build();
        } catch (InterruptedException failure) {
            Thread.currentThread().interrupt();
            return ToolResultPayload.failure("material_interrupted", "材料处理已中断", "材料处理已中断，未交付本次产物。");
        } catch (IllegalArgumentException failure) {
            return ToolResultPayload.failure("material_access_denied", failure.getMessage(), "材料访问失败：" + failure.getMessage());
        } catch (Exception failure) {
            log.error("材料工具执行失败，toolName={}", name, failure);
            return ToolResultPayload.failure("material_output_failed", "材料输出持久化失败",
                    "材料输出持久化失败，本次结果不可作为已交付文件使用。");
        }
    }

    private void ensureNotInterrupted() throws InterruptedException {
        if (Thread.currentThread().isInterrupted()) throw new InterruptedException("材料处理已中断");
    }

    /** Python 返回相对路径；Java 从会话工作区读取并写入已有 Local/S3 内容 Port。 */
    private Map<String, Object> persistWorkspaceOutput(Map<String, Object> output, String workspaceRoot) throws Exception {
        String id = String.valueOf(output.get("artifactId"));
        String fileName = String.valueOf(output.get("fileName"));
        String relative = String.valueOf(output.get("relativePath"));
        if (!id.matches("[A-Za-z0-9][A-Za-z0-9_-]{0,127}")
                || fileName.isBlank() || fileName.contains("/") || fileName.contains("\\")
                || !relative.startsWith("outputs/") || relative.contains("\\"))
            throw new IllegalArgumentException("材料输出描述无效");
        Path root = Path.of(workspaceRoot).toAbsolutePath().normalize();
        Path path = root.resolve(relative).normalize();
        if (!path.startsWith(root.resolve("outputs")) || !path.getFileName().toString().equals(fileName))
            throw new IllegalArgumentException("材料输出路径无效");
        Path current = root;
        for (Path part : root.relativize(path)) {
            current = current.resolve(part);
            if (Files.isSymbolicLink(current)) throw new IllegalArgumentException("材料输出不能包含符号链接");
        }
        if (!Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS))
            throw new IllegalArgumentException("材料输出文件不存在");
        long size = Files.size(path);
        if (size == 0 || size > 32L * 1024 * 1024) throw new IllegalArgumentException("材料输出文件大小无效");
        byte[] content = Files.readAllBytes(path);
        if (content.length == 0 || content.length > 32 * 1024 * 1024)
            throw new IllegalArgumentException("材料输出文件大小无效");
        String hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(content));
        if ("code_execution".equals(name) && !hash.equals(output.get("sha256")))
            throw new IllegalArgumentException("代码执行输出在采集后发生变化");
        String key = keys.build(id);
        String mime = java.net.URLConnection.guessContentTypeFromName(fileName);
        // 与 Python 存储侧保持一致，避免 CSV 在不同宿主环境被误认为旧 Excel 格式。
        if (fileName.toLowerCase(java.util.Locale.ROOT).endsWith(".csv")) mime = "text/csv";
        if (mime == null) mime = "application/octet-stream";
        ArtifactContentLocator locator = new ArtifactContentLocator(writeStorageType, key, null);
        boolean written = false;
        try {
            ArtifactStoredContent stored = writer.write(ArtifactContentWriteRequest.builder()
                    .storageType(writeStorageType).storageKey(key).content(content).mimeType(mime).build());
            written = true;
            if (stored == null || stored.getSize() != content.length)
                throw new IllegalStateException("材料输出写入不完整");
        } catch (Exception failure) {
            // Writer 拒绝同 key 写入时不能删除原对象；只有本次确认写入后才可补偿。
            if (written) {
                try { remover.remove(locator); } catch (Exception cleanup) { failure.addSuppressed(cleanup); }
            }
            throw failure;
        }
        Map<String, Object> descriptor = new LinkedHashMap<>();
        descriptor.put("artifactId", id);
        descriptor.put("name", fileName);
        descriptor.put("artifactType", "file");
        descriptor.put("artifactRole", "output");
        descriptor.put("visibility", "visible");
        descriptor.put("sourceType", "code_execution".equals(name) ? "code_execution" : "material_tool");
        descriptor.put("sourceName", name);
        descriptor.put("fileName", fileName);
        descriptor.put("storageType", writeStorageType);
        descriptor.put("storageKey", key);
        descriptor.put("storageRef", key);
        descriptor.put("contentSummary", name + " 生成文件");
        descriptor.put("mimeType", mime);
        descriptor.put("fileSize", content.length);
        descriptor.put("fileHash", hash);
        ArtifactPreviewDescriptor preview = null;
        if (ArtifactPreviewPolicy.isPreviewableRasterImage(mime)
                && ArtifactPreviewPolicy.matchesRasterSignature(mime, content))
            preview = ArtifactPreviewDescriptor.imageV1();
        else if ("text/markdown".equals(mime)
                && content.length <= ArtifactPreviewPolicy.PREVIEW_LIMIT_BYTES
                && ArtifactPreviewPolicy.isUtf8Text(content))
            preview = ArtifactPreviewDescriptor.markdownV1();
        else if ("text/html".equals(mime)
                && content.length <= ArtifactPreviewPolicy.PREVIEW_LIMIT_BYTES
                && ArtifactPreviewPolicy.isUtf8Text(content))
            preview = ArtifactPreviewDescriptor.htmlV1();
        else if (ArtifactPreviewPolicy.isPlainText(mime)
                && content.length <= ArtifactPreviewPolicy.PREVIEW_LIMIT_BYTES
                && ArtifactPreviewPolicy.isUtf8Text(content))
            preview = ArtifactPreviewDescriptor.textV1();
        if (preview != null)
            descriptor.put("metadata", Map.of("preview", Map.of("kind", preview.getKind(),
                    "schemaVersion", ArtifactPreviewDescriptor.V1)));
        return descriptor;
    }
}
