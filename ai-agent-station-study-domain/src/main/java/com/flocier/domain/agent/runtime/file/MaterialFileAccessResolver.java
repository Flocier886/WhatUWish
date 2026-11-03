package com.flocier.domain.agent.runtime.file;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactContentLocator;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactContentStore;
import com.flocier.domain.ledger.adapter.repository.IArtifactLedgerRepository;
import com.flocier.domain.ledger.model.entity.ArtifactLedgerEntity;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** 材料工具的唯一文件授权入口：模型只提交本轮相对路径或同会话可见 Artifact ID。 */
@Service
@RequiredArgsConstructor
public class MaterialFileAccessResolver {
    private static final long MAX_FILE_BYTES = 32L * 1024 * 1024;
    private static final long MAX_TOTAL_BYTES = 64L * 1024 * 1024;
    private static final int MAX_FILES = 20;
    private static final Set<String> PATH_KEYS = Set.of("file_path", "file_path_2", "source_path", "source_files", "merge_files");
    private static final Set<String> ARTIFACT_KEYS = Set.of("artifact", "left_artifact", "right_artifact");
    private static final Set<String> DATASET_KEYS = Set.of("data", "left_data", "right_data");
    private static final Set<String> OUTPUT_KEYS = Set.of("output_path", "output_dir");
    private static final Map<String, Set<String>> TOOL_SUFFIXES = Map.ofEntries(
            Map.entry("pdf_reader", Set.of(".pdf")),
            Map.entry("pdf_structure", Set.of(".pdf")),
            Map.entry("citation_extractor", Set.of(".pdf")),
            Map.entry("word_reader", Set.of(".doc", ".docx", ".docm")),
            Map.entry("excel_reader", Set.of(".xls", ".xlsx", ".xlsm")),
            Map.entry("csv_processor", Set.of(".csv", ".tsv")),
            Map.entry("html_processor", Set.of(".html", ".htm")),
            Map.entry("markdown_processor", Set.of(".md", ".markdown")),
            Map.entry("image_ocr", Set.of(".png", ".jpg", ".jpeg", ".bmp", ".webp", ".tif", ".tiff", ".gif")));

    private final RunWorkspaceService workspace;
    private final IArtifactLedgerRepository artifacts;
    private final ArtifactContentStore contentStore;

    /** 逐字段处理嵌套材料引用；不得让 Python 根据模型字符串猜测宿主路径或存储 key。 */
    public Prepared prepare(AgentContext context, String toolName, Map<String, Object> arguments) {
        workspace.root(context);
        if (context.getSessionId() == null || context.getSessionId().isBlank()
                || context.getAttribute("runId") == null) throw new IllegalArgumentException("材料运行上下文不完整");
        Map<String, Object> input = arguments == null ? Map.of() : arguments;
        List<DeliveredFile> files = new ArrayList<>();
        String operation = String.valueOf(input.getOrDefault("operation", "read")).toLowerCase();
        boolean mutateSource = "text_processor".equals(toolName)
                && Set.of("write", "append", "prepend", "insert", "replace", "transform", "join").contains(operation);
        mutateSource |= "markdown_processor".equals(toolName)
                && Set.of("write", "create", "append", "prepend", "insert_section",
                "replace_section", "delete_section", "format", "build_table",
                "build_list", "merge", "template").contains(operation);
        mutateSource |= "csv_processor".equals(toolName) && "write".equals(operation);
        Map<String, Object> prepared = new LinkedHashMap<>();
        for (var entry : input.entrySet()) {
            String key = entry.getKey();
            if (isInternalKey(key)) throw new IllegalArgumentException("材料工具不接受内部存储定位参数");
            if ("csv_processor".equals(toolName) && "write".equals(operation)
                    && "file_path".equals(key) && !(entry.getValue() instanceof String value
                    && value.startsWith("outputs/")))
                throw new IllegalArgumentException("CSV 写入目标只能在 outputs/ 下");
            if (PATH_KEYS.contains(key) || ARTIFACT_KEYS.contains(key) || OUTPUT_KEYS.contains(key)) {
                prepared.put(key, mapFileField(context, key, entry.getValue(), files,
                        "file_path".equals(key) && mutateSource));
            } else if ("datasets".equals(key) && entry.getValue() instanceof List<?> list) {
                List<Object> values = new ArrayList<>();
                for (Object item : list) values.add(mapDataset(context, item, files));
                prepared.put(key, values);
            } else if ("tables".equals(key) && entry.getValue() instanceof Map<?, ?> map) {
                Map<String, Object> values = new LinkedHashMap<>();
                for (var item : map.entrySet()) values.put(String.valueOf(item.getKey()), mapDataset(context, item.getValue(), files));
                prepared.put(key, values);
            } else if ("data".equals(key) && Set.of("text_processor", "csv_processor").contains(toolName)) {
                // 文本写入正文与 CSV 行记录是业务数据，不是 dataprep 的材料引用。
                prepared.put(key, entry.getValue());
            } else if (DATASET_KEYS.contains(key)) {
                prepared.put(key, mapDataset(context, entry.getValue(), files));
            } else if ("datasets".equals(key) || "tables".equals(key)) {
                throw new IllegalArgumentException("数据集参数格式无效");
            } else {
                if (containsLocator(entry.getValue()))
                    throw new IllegalArgumentException("材料参数包含未经授权的存储定位信息");
                prepared.put(key, entry.getValue());
            }
        }
        Set<String> allowedSuffixes = TOOL_SUFFIXES.get(toolName);
        if (allowedSuffixes != null) {
            for (DeliveredFile file : files) {
                String lowerName = file.fileName().toLowerCase(java.util.Locale.ROOT);
                if (allowedSuffixes.stream().noneMatch(lowerName::endsWith))
                    throw new IllegalArgumentException("材料类型与所选工具不匹配");
            }
        }
        return new Prepared(prepared, List.copyOf(files));
    }

    private Object mapDataset(AgentContext context, Object value, List<DeliveredFile> files) {
        if (value == null) return null;
        if (value instanceof List<?> list) {
            if (list.size() <= 10_000 && list.stream().allMatch(item -> item instanceof Map<?, ?>))
                return value; // 行记录里的 uri/storageKey 可以是普通列名，不能误判成引用。
            throw new IllegalArgumentException("内联记录格式错误或超过一万行");
        }
        if (value instanceof Map<?, ?> map) {
            if (map.size() == 1 && map.get("artifactId") instanceof String id)
                return mapFileField(context, "artifact", id, files, false);
            throw new IllegalArgumentException("数据集仅支持内联行记录、相对路径或 Artifact ID");
        }
        return mapFileField(context, "artifact", value, files, false);
    }

    private boolean containsLocator(Object value) {
        if (value instanceof Map<?, ?> map) {
            for (var entry : map.entrySet()) {
                String key = String.valueOf(entry.getKey());
                if (Set.of("uri", "storageType", "storageKey", "storageRef", "artifactId").contains(key)
                        || containsLocator(entry.getValue())) return true;
            }
        } else if (value instanceof List<?> list) {
            for (Object item : list) if (containsLocator(item)) return true;
        }
        return false;
    }

    private Object mapFileField(AgentContext context, String key, Object value,
                                List<DeliveredFile> files, boolean mutateSource) {
        if (value == null) return null;
        if (value instanceof List<?> list) {
            List<Object> mapped = new ArrayList<>();
            for (Object item : list) mapped.add(mapFileField(context, key, item, files, mutateSource));
            return mapped;
        }
        if (value instanceof Map<?, ?> map) {
            if (map.size() == 1 && map.get("artifactId") instanceof String id) {
                return mapFileField(context, "artifact", id, files, false);
            }
            throw new IllegalArgumentException("材料引用只支持相对路径或 Artifact ID");
        }
        if (!(value instanceof String text) || text.isBlank()) throw new IllegalArgumentException("材料文件引用无效");
        if (text.startsWith("@input/") || text.startsWith("@output/"))
            throw new IllegalArgumentException("材料内部令牌只能由服务端生成");
        if (OUTPUT_KEYS.contains(key) || "file_path".equals(key) && mutateSource && isNewFileOperation(context, text)) {
            workspace.writable(context, text);
            return outputToken(text);
        }
        if ("file_path".equals(key) && mutateSource && text.startsWith("outputs/")) {
            // 后续调用可以读取该文件，但写入内核始终操作隔离副本，不修改 Run 原文件。
            workspace.readable(context, text);
        }
        if (files.size() >= MAX_FILES) throw new IllegalArgumentException("材料文件数量超过上限");
        byte[] bytes;
        String name;
        if ((ARTIFACT_KEYS.contains(key) || "source_path".equals(key) || "file_path".equals(key))
                && !text.startsWith("inputs/") && !text.startsWith("outputs/")) {
            if (!text.matches("[A-Za-z0-9][A-Za-z0-9_-]{0,127}")
                    && !text.matches("[A-Fa-f0-9-]{36}"))
                throw new IllegalArgumentException("Artifact ID 格式无效");
            ArtifactLedgerEntity artifact = artifacts.findByArtifactId(text).orElseThrow(() ->
                    new IllegalArgumentException("Artifact 不存在或无权访问"));
            if (!context.getSessionId().equals(artifact.getSessionId()) || Integer.valueOf(1).equals(artifact.getDeleted())
                    || !"output".equalsIgnoreCase(artifact.getArtifactRole())
                    || !"visible".equalsIgnoreCase(artifact.getVisibility())) {
                throw new IllegalArgumentException("Artifact 不属于当前可访问会话");
            }
            long size = artifact.getFileSize() == null ? -1 : artifact.getFileSize();
            if (size <= 0 || size > MAX_FILE_BYTES || artifact.getStorageType() == null || artifact.getStorageKey() == null)
                throw new IllegalArgumentException("Artifact 大小或存储描述不受支持");
            if ("file_path".equals(key) && mutateSource)
                throw new IllegalArgumentException("不能直接修改 Artifact；请先复制到本轮 outputs/");
            try (InputStream stream = contentStore.openDownload(new ArtifactContentLocator(
                    artifact.getStorageType(), artifact.getStorageKey(), null))) {
                bytes = readBounded(stream, size);
            } catch (IOException failure) { throw new IllegalArgumentException("Artifact 内容不可读取", failure); }
            name = artifact.getFileName() == null ? "artifact.bin" : artifact.getFileName();
        } else {
            if (!text.startsWith("inputs/") && !text.startsWith("outputs/"))
                throw new IllegalArgumentException("只接受本轮工作区相对路径");
            Path path = workspace.readable(context, text);
            if (!Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS)) throw new IllegalArgumentException("材料文件不存在");
            if (text.startsWith("inputs/")) {
                List<RunWorkspaceService.MaterializedFile> manifest = context.getAttribute(RunWorkspaceService.FILES_ATTRIBUTE);
                if (manifest == null || manifest.stream().noneMatch(file -> file.path().equals(text)))
                    throw new IllegalArgumentException("输入文件不在本轮已选清单中");
                RunWorkspaceService.MaterializedFile selected = manifest.stream()
                        .filter(file -> file.path().equals(text)).findFirst().orElseThrow();
                // getAttribute 是泛型方法；直接作为 String.valueOf 实参会误选 char[] 重载。
                Object runIdAttribute = context.getAttribute("runId");
                String runId = String.valueOf(runIdAttribute);
                String identity = "conversation-file:input:" + runId + ":" + selected.fileId();
                String inputId = java.util.UUID.nameUUIDFromBytes(identity.getBytes(java.nio.charset.StandardCharsets.UTF_8)).toString();
                ArtifactLedgerEntity inputArtifact = artifacts.findByArtifactId(inputId).orElseThrow(() ->
                        new IllegalArgumentException("本轮输入文件尚未登记"));
                if (!runId.equals(inputArtifact.getRunId())
                        || !context.getSessionId().equals(inputArtifact.getSessionId())
                        || !"input".equalsIgnoreCase(inputArtifact.getArtifactRole())
                        || Integer.valueOf(1).equals(inputArtifact.getDeleted()))
                    throw new IllegalArgumentException("本轮输入文件授权失效");
            }
            try {
                long size = Files.size(path);
                if (size <= 0 || size > MAX_FILE_BYTES) throw new IllegalArgumentException("材料文件大小超限");
                try (InputStream stream = Files.newInputStream(path)) { bytes = readBounded(stream, size); }
            } catch (IOException failure) { throw new IllegalArgumentException("材料文件不可读取", failure); }
            name = path.getFileName().toString();
            if (text.startsWith("inputs/")) {
                List<RunWorkspaceService.MaterializedFile> selectedFiles = context.getAttribute(RunWorkspaceService.FILES_ATTRIBUTE);
                RunWorkspaceService.MaterializedFile selected = selectedFiles.stream().filter(file -> file.path().equals(text))
                        .findFirst().orElseThrow();
                name = selected.name();
            }
        }
        long total = bytes.length;
        for (DeliveredFile file : files) total += file.content().length;
        if (total > MAX_TOTAL_BYTES) throw new IllegalArgumentException("本次材料总大小超过上限");
        String token = "@input/" + files.size();
        files.add(new DeliveredFile(name, bytes));
        return token;
    }

    private boolean isNewFileOperation(AgentContext context, String text) {
        if (!text.startsWith("outputs/")) return false;
        Path target = workspace.writable(context, text);
        return !Files.exists(target, LinkOption.NOFOLLOW_LINKS);
    }

    private String outputToken(String text) {
        if (text == null || !text.startsWith("outputs/") || text.contains("\\") || text.contains("..")
                || text.contains(":") || text.contains("//")) throw new IllegalArgumentException("生成文件只允许 outputs/ 相对路径");
        String relative = text.substring("outputs/".length());
        if (relative.isBlank() || relative.endsWith("/") || relative.startsWith("/"))
            throw new IllegalArgumentException("生成文件路径无效");
        return "@output/" + relative;
    }

    private boolean isInternalKey(String key) {
        return Set.of("uri", "storageType", "storageKey", "storageRef", "workspace_root", "workspaceRoot",
                "request_id", "fileInfo", "file_store").contains(key);
    }

    private byte[] readBounded(InputStream stream, long expectedSize) throws IOException {
        byte[] data = stream.readNBytes((int) Math.min(MAX_FILE_BYTES + 1, expectedSize + 1));
        if (data.length != expectedSize || stream.read() != -1) throw new IllegalArgumentException("材料读取大小不符");
        return data;
    }

    public record DeliveredFile(String fileName, byte[] content) { }
    public record Prepared(Map<String, Object> arguments, List<DeliveredFile> files) { }
}
