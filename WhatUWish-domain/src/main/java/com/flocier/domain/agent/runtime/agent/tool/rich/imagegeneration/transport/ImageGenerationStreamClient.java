package com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.transport;

import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.ImageGenerationCancellationSignal;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.protocol.ImageGenerationStartRequest;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.protocol.ImageGenerationFinalResult;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.protocol.ImageGenerationStreamEvent;

import java.util.function.Consumer;

/** Image 私有 SSE 传输端口；不依赖 Ledger、Artifact Runtime 或 UI。 */
public interface ImageGenerationStreamClient {
    ImageGenerationFinalResult stream(String pythonService, String endpoint, ImageGenerationStartRequest request,
                                      Consumer<ImageGenerationStreamEvent> eventConsumer);

    /**
     * 带取消信号的流式读取；默认忽略信号，保持既有实现兼容。
     * 取消已受理时应中断阻塞读并抛出 {@code ImageGenerationCancelledException}。
     */
    default ImageGenerationFinalResult stream(String pythonService, String endpoint, ImageGenerationStartRequest request,
                                              ImageGenerationCancellationSignal cancellationSignal,
                                              Consumer<ImageGenerationStreamEvent> eventConsumer) {
        return stream(pythonService, endpoint, request, eventConsumer);
    }
}
