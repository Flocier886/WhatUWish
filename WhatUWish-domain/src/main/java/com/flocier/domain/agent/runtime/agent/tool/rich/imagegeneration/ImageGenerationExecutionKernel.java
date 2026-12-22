package com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration;

import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.protocol.ImageGenerationStartRequest;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.protocol.ImageGenerationFinalResult;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.protocol.ImageGenerationStreamEvent;

import java.util.function.Consumer;

/**
 * 图片生成两类入口共享的私有执行边界。
 *
 * <p>该内核只负责 Java/Python 流式协议、终态一致性和受控错误收口，不记录 Runtime 账本、
 * 不登记 Artifact，也不构造 LLM observation。Agent Tool 与图片工作台分别在入口侧完成这些职责。</p>
 */
public interface ImageGenerationExecutionKernel {

    ImageGenerationFinalResult execute(
            String pythonService,
            String pythonEndpoint,
            ImageGenerationStartRequest request,
            Consumer<ImageGenerationStreamEvent> eventConsumer
    );

    /**
     * 带协作式取消信号的执行入口；默认实现忽略信号，保持既有调用方与测试替身兼容。
     * 取消已受理时实现应在阻塞读写检查点抛出 {@code ImageGenerationCancelledException}。
     */
    default ImageGenerationFinalResult execute(
            String pythonService,
            String pythonEndpoint,
            ImageGenerationStartRequest request,
            ImageGenerationCancellationSignal cancellationSignal,
            Consumer<ImageGenerationStreamEvent> eventConsumer
    ) {
        return execute(pythonService, pythonEndpoint, request, eventConsumer);
    }
}
