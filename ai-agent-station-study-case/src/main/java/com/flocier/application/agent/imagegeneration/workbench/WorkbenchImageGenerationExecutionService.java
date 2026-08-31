package com.flocier.application.agent.imagegeneration.workbench;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.BaseTool;
import com.flocier.domain.agent.runtime.agent.tool.ToolCollectionFactory;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.ImageGenerationTool;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactContentWriteRequest;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactContentWriter;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactObjectKeyBuilder;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactStoredContent;
import com.flocier.domain.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.ledger.service.LedgerFactService;
import com.flocier.domain.ledger.service.LedgerRecordingService;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ThreadPoolExecutor;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.apache.commons.lang3.StringUtils;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/**
 * 图片工作台的唯一执行入口：先建立 Run、将上传图片登记为受控 input Artifact，
 * 再直接复用正式 Image Rich Tool。该服务不提供第二套生图协议或输出存储模型。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class WorkbenchImageGenerationExecutionService {

    public static final String AGENT_ID = "image_generation_workbench";
    private static final long MAX_SINGLE_BYTES = 10L * 1024L * 1024L;
    private static final long MAX_TOTAL_BYTES = 50L * 1024L * 1024L;
    private static final int MAX_INPUT_COUNT = 10;

    private final ArtifactContentWriter artifactContentWriter;
    private final LedgerRecordingService ledgerRecordingService;
    private final LedgerFactService ledgerFactService;
    private final ToolCollectionFactory toolCollectionFactory;
    private final ThreadPoolExecutor threadPoolExecutor;

    @Value("${artifact.content.write-storage-type:local_artifact_storage}")
    private String writeStorageType;

    @Value("${artifact.content.write-prefix:${artifact.content.s3.prefix:}}")
    private String writePrefix;

    /** 在 SSE 建立前只校验并分配稳定 Run 身份，不写对象存储或账本。 */
    public WorkbenchImageGenerationPreparedRun prepare(WorkbenchImageGenerationCommand command) {
        validateCommand(command);
        return new WorkbenchImageGenerationPreparedRun(command.getSessionId(), UUID.randomUUID().toString(),
                UUID.randomUUID().toString(), command);
    }

    /** 调度后不再依赖 Multipart 临时文件；控制器已经将受限 bytes 复制到 command。 */
    public void dispatch(WorkbenchImageGenerationPreparedRun preparedRun) {
        threadPoolExecutor.execute(() -> execute(preparedRun));
    }

    private void execute(WorkbenchImageGenerationPreparedRun preparedRun) {
        AgentContext context = context(preparedRun);
        try {
            ledgerFactService.recordRunStarted(context, AGENT_ID, "image_generation_workbench");
            UploadedArtifacts inputs = persistInputs(context, preparedRun);
            ToolExecutionResult result = imageTool(context).executeRich(toolRequest(preparedRun, inputs), context);
            if (result.isSuccess()) {
                ledgerFactService.recordRunFinished(context, "COMPLETED", safeSummary(result), null, null);
            } else {
                ledgerFactService.recordRunFinished(context, "FAILED", null, result.getErrorCode(), safeSummary(result));
            }
        } catch (RuntimeException exception) {
            log.error("image workbench execution failed, runId={}, requestId={}", preparedRun.getRunId(), preparedRun.getRequestId(), exception);
            ledgerFactService.recordRunFinished(context, "FAILED", null, "image_generation_workbench_failed",
                    "图片工作台执行失败，未完成的输入或生成结果不会作为可交付文件展示。");
        }
    }

    private AgentContext context(WorkbenchImageGenerationPreparedRun preparedRun) {
        AgentContext context = AgentContext.builder()
                .requestId(preparedRun.getRequestId())
                .sessionId(preparedRun.getSessionId())
                .traceId(preparedRun.getRequestId())
                .query(preparedRun.getCommand().getPrompt())
                .task(preparedRun.getCommand().getPrompt())
                .currentStep(1)
                .maxStep(1)
                .build();
        context.setAttribute("runId", preparedRun.getRunId());
        context.setAttribute("agentId", AGENT_ID);
        return context;
    }

    private UploadedArtifacts persistInputs(AgentContext context, WorkbenchImageGenerationPreparedRun preparedRun) {
        List<String> references = persistRole(context, preparedRun.references(), "reference");
        List<String> masks = persistRole(context, preparedRun.masks(), "mask");
        return new UploadedArtifacts(references, masks);
    }

    private List<String> persistRole(AgentContext context, List<WorkbenchImageInput> inputs, String role) {
        List<String> artifactIds = new ArrayList<>();
        for (int index = 0; index < inputs.size(); index++) {
            WorkbenchImageInput input = inputs.get(index);
            String artifactId = UUID.randomUUID().toString();
            String key = new ArtifactObjectKeyBuilder(writePrefix).build(artifactId);
            String mimeType = detectedMime(input.getContent());
            ArtifactStoredContent stored = artifactContentWriter.write(ArtifactContentWriteRequest.builder()
                    .storageType(writeStorageType)
                    .storageKey(key)
                    .mimeType(mimeType)
                    .content(input.getContent())
                    .build());
            if (stored == null || stored.getSize() != input.getContent().length) {
                throw new IllegalStateException("图片输入存储确认失败");
            }
            Instant now = Instant.now();
            Object runIdAttribute = context.getAttribute("runId");
            ArtifactLedgerEntity artifact = ArtifactLedgerEntity.builder()
                    .artifactId(artifactId)
                    .runId(runIdAttribute == null ? null : String.valueOf(runIdAttribute))
                    .sessionId(context.getSessionId())
                    .requestId(context.getRequestId())
                    .traceId(context.getTraceId())
                    .artifactRole("input")
                    .visibility("internal")
                    .sourceType("user_upload")
                    .sourceId("image_generation_workbench:" + role + ":" + index)
                    .sourceName(AGENT_ID)
                    .artifactType("image")
                    .artifactName(safeFileName(input.getFileName(), mimeType, index))
                    .fileName(safeFileName(input.getFileName(), mimeType, index))
                    .storageType(writeStorageType)
                    .storageKey(key)
                    .storageRef("local_artifact_storage".equals(writeStorageType) ? key : null)
                    .mimeType(mimeType)
                    .size((long) input.getContent().length)
                    .fileSize((long) input.getContent().length)
                    .fileHash(sha256(input.getContent()))
                    .deleted(0)
                    .idempotencyKey("workbench-upload:" + artifactId)
                    .createdAt(now)
                    .updatedAt(now)
                    .ext(Map.of("inputRole", role, "inputOrder", index, "uploadChannel", AGENT_ID))
                    .build();
            if (ledgerRecordingService.recordArtifact(artifact) == null) {
                throw new IllegalStateException("图片输入 Artifact 账本登记失败");
            }
            artifactIds.add(artifactId);
        }
        return List.copyOf(artifactIds);
    }

    private ImageGenerationTool imageTool(AgentContext context) {
        BaseTool tool = toolCollectionFactory.create(context).getRequired("image_generation_tool");
        if (!(tool instanceof ImageGenerationTool imageTool)) {
            throw new IllegalStateException("image_generation_tool 未按正式 Rich Tool 装配");
        }
        return imageTool;
    }

    private ToolInvokeRequest toolRequest(WorkbenchImageGenerationPreparedRun preparedRun, UploadedArtifacts inputs) {
        WorkbenchImageGenerationCommand command = preparedRun.getCommand();
        Map<String, Object> arguments = new LinkedHashMap<>();
        arguments.put("prompt", command.getPrompt());
        if (StringUtils.isNotBlank(command.getMode())) arguments.put("mode", command.getMode());
        arguments.put("referenceArtifactIds", inputs.references());
        arguments.put("maskArtifactIds", inputs.masks());
        if (StringUtils.isNotBlank(command.getOutputFileName())) arguments.put("outputFileName", command.getOutputFileName());
        if (StringUtils.isNotBlank(command.getSize())) arguments.put("size", command.getSize());
        if (command.getCount() != null) arguments.put("n", command.getCount());
        return ToolInvokeRequest.builder()
                .toolName("image_generation_tool")
                .toolCallId(UUID.randomUUID().toString())
                .arguments(arguments)
                .metadata(Map.of("trigger", AGENT_ID))
                .sourceHint(AGENT_ID)
                .requestId(preparedRun.getRequestId())
                .sessionId(preparedRun.getSessionId())
                .step(1)
                .build();
    }

    private void validateCommand(WorkbenchImageGenerationCommand command) {
        if (command == null || StringUtils.isBlank(command.getSessionId()) || StringUtils.isBlank(command.getPrompt())) {
            throw new IllegalArgumentException("图片工作台缺少会话或生成描述");
        }
        List<WorkbenchImageInput> references = command.getReferences() == null ? List.of() : command.getReferences();
        List<WorkbenchImageInput> masks = command.getMasks() == null ? List.of() : command.getMasks();
        if (references.size() > MAX_INPUT_COUNT || masks.size() > MAX_INPUT_COUNT || masks.size() > references.size()) {
            throw new IllegalArgumentException("参考图或遮罩图数量不符合约束");
        }
        if ("edits".equals(command.getMode()) && references.isEmpty()) {
            throw new IllegalArgumentException("edits 模式至少需要一张参考图");
        }
        long total = 0L;
        for (WorkbenchImageInput input : concat(references, masks)) {
            if (input == null || input.getContent() == null || input.getContent().length == 0
                    || input.getContent().length > MAX_SINGLE_BYTES) {
                throw new IllegalArgumentException("上传图片大小不符合约束");
            }
            total += input.getContent().length;
            if (total > MAX_TOTAL_BYTES) throw new IllegalArgumentException("上传图片总大小超过约束");
            String detected = detectedMime(input.getContent());
            String declared = normalizeMime(input.getDeclaredMimeType());
            if (StringUtils.isNotBlank(declared) && !declared.equals(detected)) {
                throw new IllegalArgumentException("上传图片类型与内容不一致");
            }
        }
    }

    private List<WorkbenchImageInput> concat(List<WorkbenchImageInput> references, List<WorkbenchImageInput> masks) {
        List<WorkbenchImageInput> all = new ArrayList<>(references);
        all.addAll(masks);
        return all;
    }

    private String detectedMime(byte[] bytes) {
        if (bytes.length >= 8 && bytes[0] == (byte) 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4e && bytes[3] == 0x47
                && bytes[4] == 0x0d && bytes[5] == 0x0a && bytes[6] == 0x1a && bytes[7] == 0x0a) return "image/png";
        if (bytes.length >= 3 && bytes[0] == (byte) 0xff && bytes[1] == (byte) 0xd8 && bytes[2] == (byte) 0xff) return "image/jpeg";
        if (bytes.length >= 12 && new String(bytes, 0, 4, StandardCharsets.US_ASCII).equals("RIFF")
                && new String(bytes, 8, 4, StandardCharsets.US_ASCII).equals("WEBP")) return "image/webp";
        if (bytes.length >= 6 && (new String(bytes, 0, 6, StandardCharsets.US_ASCII).equals("GIF87a")
                || new String(bytes, 0, 6, StandardCharsets.US_ASCII).equals("GIF89a"))) return "image/gif";
        if (bytes.length >= 2 && bytes[0] == 'B' && bytes[1] == 'M') return "image/bmp";
        throw new IllegalArgumentException("仅支持 PNG、JPEG、WEBP、GIF 或 BMP 栅格图片");
    }

    private String normalizeMime(String value) {
        return value == null ? "" : value.split(";", 2)[0].trim().toLowerCase(Locale.ROOT);
    }

    private String safeFileName(String raw, String mimeType, int index) {
        String value = raw == null ? "" : raw.replaceAll("[\\\\/:*?\"<>|\\r\\n]", "_").trim();
        String extension = switch (mimeType) {
            case "image/png" -> ".png";
            case "image/jpeg" -> ".jpg";
            case "image/webp" -> ".webp";
            case "image/gif" -> ".gif";
            default -> ".bmp";
        };
        if (value.isBlank()) return "workbench-input-" + (index + 1) + extension;
        return value.length() > 160 ? value.substring(0, 160) : value;
    }

    private String sha256(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("JVM 不支持 SHA-256", exception);
        }
    }

    private String safeSummary(ToolExecutionResult result) {
        String value = result == null ? null : StringUtils.firstNonBlank(result.getPreferredObservationText(), result.getLlmObservation(), result.getErrorMessage());
        return StringUtils.abbreviate(StringUtils.defaultIfBlank(value, "图片生成已完成。"), 800);
    }

    private record UploadedArtifacts(List<String> references, List<String> masks) { }
}
