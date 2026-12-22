package com.flocier.domain.agent.image.service;

import com.flocier.domain.agent.image.cancel.ImageWorkbenchCancellationHandle;
import com.flocier.domain.agent.image.cancel.ImageWorkbenchCancellationRegistry;
import com.flocier.domain.agent.image.model.ImageWorkbenchGenerationCommand;
import com.flocier.domain.agent.image.model.ImageWorkbenchResult;
import com.flocier.domain.agent.image.model.ImageWorkbenchStatuses;
import com.flocier.domain.agent.image.policy.ImageWorkbenchPolicy;
import com.flocier.domain.agent.runtime.config.ReactorConfig;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.ImageGenerationCancellationSignal;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.ImageGenerationExecutionKernel;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.protocol.ImageGenerationCancelledException;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.protocol.ImageGenerationFinalResult;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.ImageGenerationInputArtifactDescriptor;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.protocol.ImageGenerationStartRequest;
import com.flocier.domain.agent.artifact.content.ArtifactDeliveryFile;
import com.flocier.domain.agent.ledger.adapter.repository.rich.imagegeneration.IImageGenerationExecutionRepository;
import com.flocier.domain.agent.ledger.model.entity.rich.imagegeneration.ImageGenerationExecutionEntity;
import com.flocier.types.imagegeneration.exception.WorkbenchImageGenerationException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import lombok.extern.slf4j.Slf4j;
import org.apache.commons.lang3.StringUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/**
 * 图片工作台直接生成用例的领域编排。
 *
 * <p>复用 Agent Rich Tool 的图片执行内核，但不创建 Run、Tool Invocation、Runtime Event
 * 或 Replay；输入与输出 Artifact 分别由 {@link ImageWorkbenchArtifactService} 登记。</p>
 */
@Slf4j
@Service
public class ImageWorkbenchGenerationService {

    private final ImageWorkbenchArtifactService artifactService;
    private final ImageWorkbenchExecutionService executionService;
    private final IImageGenerationExecutionRepository executionRepository;
    private final ImageGenerationExecutionKernel executionKernel;
    private final ReactorConfig reactorConfig;
    private final ImageWorkbenchCancellationRegistry cancellationRegistry;

    /** 兼容既有调用与定向测试的构造入口；使用独立内存取消登记表。 */
    public ImageWorkbenchGenerationService(
            ImageWorkbenchArtifactService artifactService,
            ImageWorkbenchExecutionService executionService,
            IImageGenerationExecutionRepository executionRepository,
            ImageGenerationExecutionKernel executionKernel,
            ReactorConfig reactorConfig
    ) {
        this(artifactService, executionService, executionRepository, executionKernel, reactorConfig,
                new ImageWorkbenchCancellationRegistry());
    }

    @Autowired
    public ImageWorkbenchGenerationService(
            ImageWorkbenchArtifactService artifactService,
            ImageWorkbenchExecutionService executionService,
            IImageGenerationExecutionRepository executionRepository,
            ImageGenerationExecutionKernel executionKernel,
            ReactorConfig reactorConfig,
            ImageWorkbenchCancellationRegistry cancellationRegistry
    ) {
        this.artifactService = artifactService;
        this.executionService = executionService;
        this.executionRepository = executionRepository;
        this.executionKernel = executionKernel;
        this.reactorConfig = reactorConfig;
        this.cancellationRegistry = cancellationRegistry;
    }

    /** 执行一次工作台图片生成；受控失败或取消也保留执行记录与已确认的输出 Artifact。 */
    public ImageWorkbenchResult execute(ImageWorkbenchGenerationCommand command) {
        ImageWorkbenchPolicy.validate(command);
        Instant startedAt = Instant.now();
        String executionId = resolveExecutionId(command);
        if (executionRepository.findByImageGenerationExecutionId(executionId).isPresent()) {
            throw new WorkbenchImageGenerationException("image_generation_request_invalid", "图片生成执行标识已被使用。");
        }
        ImageWorkbenchCancellationHandle cancellation = cancellationRegistry.register(executionId)
                .orElseThrow(() -> new WorkbenchImageGenerationException(
                        "image_generation_request_invalid", "图片生成执行标识已被使用。"));
        try {
            String requestId = UUID.randomUUID().toString();
            ImageGenerationExecutionEntity execution = executionService.start(command, executionId, requestId, startedAt);

            List<ArtifactDeliveryFile> outputArtifacts = new ArrayList<>();
            try {
                ImageWorkbenchArtifactService.PersistedInputs inputs =
                        artifactService.persistInputs(execution, command, startedAt);
                executionRepository.saveInputArtifacts(inputs.relations());
                ImageGenerationCancellationSignal.throwIfCancelled(cancellation);
                ImageGenerationStartRequest request = startRequest(command, executionId, inputs);
                PythonEndpoint endpoint = pythonEndpoint();
                ImageGenerationFinalResult result = executionKernel.execute(
                        endpoint.pythonService(),
                        endpoint.pythonEndpoint(),
                        request,
                        cancellation,
                        event -> registerOutput(execution, event, outputArtifacts)
                );
                if (result == null || !ImageWorkbenchStatuses.COMPLETED.equals(result.getStatus())
                        || outputArtifacts.isEmpty()) {
                    throw new WorkbenchImageGenerationException(
                            result == null ? "image_generation_protocol_error"
                                    : firstNonBlank(result.getErrorCode(), "image_generation_failed"),
                            result == null ? "图片生成没有返回可信终态。" : result.getSummary()
                    );
                }
                executionService.finish(execution, ImageWorkbenchStatuses.COMPLETED, result, null, null,
                        outputArtifacts.size());
                cancellationRegistry.acknowledgeTerminal(executionId, ImageWorkbenchStatuses.COMPLETED);
                return result(execution, outputArtifacts);
            } catch (ImageGenerationCancelledException exception) {
                return cancelled(execution, outputArtifacts);
            } catch (WorkbenchImageGenerationException exception) {
                executionService.finish(execution, ImageWorkbenchStatuses.FAILED, null, exception.getErrorCode(),
                        exception.getMessage(), outputArtifacts.size());
                cancellationRegistry.acknowledgeTerminal(executionId, ImageWorkbenchStatuses.FAILED);
                return failure(execution, outputArtifacts, exception.getErrorCode(), exception.getMessage());
            } catch (RuntimeException exception) {
                log.error("image workbench execution failed, executionId={}, sessionId={}",
                        executionId, command.getSessionId(), exception);
                executionService.finish(execution, ImageWorkbenchStatuses.FAILED, null, "image_generation_execution_error",
                        "图片工作台生成未能完成可信交付。", outputArtifacts.size());
                cancellationRegistry.acknowledgeTerminal(executionId, ImageWorkbenchStatuses.FAILED);
                return failure(execution, outputArtifacts, "image_generation_execution_error", "图片工作台生成未能完成可信交付。");
            }
        } finally {
            cancellationRegistry.remove(executionId);
        }
    }

    private String resolveExecutionId(ImageWorkbenchGenerationCommand command) {
        String supplied = command == null ? null : command.getExecutionId();
        return StringUtils.isNotBlank(supplied) ? supplied.trim() : UUID.randomUUID().toString();
    }

    /** 取消只收敛执行记录；已确认的输出 Artifact 保留为部分交付，不回滚。 */
    private ImageWorkbenchResult cancelled(
            ImageGenerationExecutionEntity execution,
            List<ArtifactDeliveryFile> outputArtifacts
    ) {
        executionService.cancel(execution, outputArtifacts.size());
        cancellationRegistry.acknowledgeTerminal(execution.getImageGenerationExecutionId(), ImageWorkbenchStatuses.CANCELLED);
        return failure(execution, outputArtifacts, ImageWorkbenchStatuses.ERROR_CODE_CANCELLED,
                ImageWorkbenchStatuses.CANCELLED_SUMMARY);
    }

    /** 只把 artifact_created 阶段交给 Artifact 登记，其他阶段不产生输出文件。 */
    private void registerOutput(
            ImageGenerationExecutionEntity execution,
            com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.protocol.ImageGenerationStreamEvent event,
            List<ArtifactDeliveryFile> outputs
    ) {
        if (event == null || !"artifact_created".equals(event.getPhase())) {
            return;
        }
        outputs.add(artifactService.registerOutput(execution, event));
    }

    private ImageGenerationStartRequest startRequest(
            ImageWorkbenchGenerationCommand command,
            String executionId,
            ImageWorkbenchArtifactService.PersistedInputs inputs
    ) {
        Map<String, Object> arguments = new LinkedHashMap<>();
        arguments.put("prompt", command.getPrompt());
        arguments.put("mode", ImageWorkbenchPolicy.resolveMode(command.getMode(), inputs.references()));
        arguments.put("referenceArtifactIds", inputs.references().stream()
                .map(ImageGenerationInputArtifactDescriptor::getArtifactId).toList());
        arguments.put("maskArtifactIds", inputs.masks().stream()
                .map(ImageGenerationInputArtifactDescriptor::getArtifactId).toList());
        arguments.put("outputFileName", command.getOutputFileName());
        arguments.put("size", command.getSize());
        arguments.put("n", command.getCount());
        return ImageGenerationStartRequest.fromArguments(arguments, executionId)
                .withResolvedInputs(inputs.references(), inputs.masks());
    }

    private ImageWorkbenchResult result(
            ImageGenerationExecutionEntity execution,
            List<ArtifactDeliveryFile> outputArtifacts
    ) {
        return ImageWorkbenchResult.builder()
                .executionId(execution.getImageGenerationExecutionId())
                .status(execution.getStatus())
                .summary(execution.getFinalSummary())
                .mode(execution.getGenerationMode())
                .size(execution.getRequestedSize())
                .requestedCount(execution.getRequestedOutputCount())
                .generatedCount(execution.getGeneratedOutputCount())
                .referenceCount(execution.getReferenceArtifactCount())
                .maskCount(execution.getMaskArtifactCount())
                .usedFallback(execution.getUsedFallback())
                .artifacts(outputArtifacts)
                .build();
    }

    private ImageWorkbenchResult failure(
            ImageGenerationExecutionEntity execution,
            List<ArtifactDeliveryFile> outputArtifacts,
            String errorCode,
            String errorMessage
    ) {
        return ImageWorkbenchResult.builder()
                .executionId(execution.getImageGenerationExecutionId())
                .status(execution.getStatus())
                .summary(execution.getFinalSummary())
                .mode(execution.getGenerationMode())
                .size(execution.getRequestedSize())
                .requestedCount(execution.getRequestedOutputCount())
                .generatedCount(execution.getGeneratedOutputCount())
                .referenceCount(execution.getReferenceArtifactCount())
                .maskCount(execution.getMaskArtifactCount())
                .usedFallback(execution.getUsedFallback())
                .errorCode(errorCode)
                .errorMessage(errorMessage)
                .artifacts(outputArtifacts)
                .build();
    }

    /** 从 Reactor 工具配置读取 Python 图片服务地址；缺失时受控失败。 */
    private PythonEndpoint pythonEndpoint() {
        Map<String, Object> config = reactorConfig.getToolConfigMap().get("image_generation_tool");
        String pythonService = config == null ? null : text(config, "pythonService");
        String pythonEndpoint = config == null ? null : text(config, "pythonEndpoint");
        if (StringUtils.isAnyBlank(pythonService, pythonEndpoint)) {
            throw new WorkbenchImageGenerationException("image_generation_config_missing", "图片生成服务未完成受控配置。");
        }
        return new PythonEndpoint(pythonService, pythonEndpoint);
    }

    private String text(Map<?, ?> values, String key) {
        Object value = values.get(key);
        return value == null ? null : String.valueOf(value);
    }

    private String firstNonBlank(String first, String fallback) {
        return StringUtils.isNotBlank(first) ? first : fallback;
    }

    private record PythonEndpoint(String pythonService, String pythonEndpoint) { }
}
