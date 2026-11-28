package com.flocier.domain.agent.runtime.agent.tool.rich.deepsearch.transport;

import com.flocier.domain.agent.runtime.agent.tool.rich.deepsearch.protocol.DeepSearchStartRequest;
import com.flocier.domain.agent.runtime.agent.tool.rich.deepsearch.protocol.DeepSearchFinalResult;
import com.flocier.domain.agent.runtime.agent.tool.rich.deepsearch.protocol.DeepSearchStreamEvent;

import java.util.function.Consumer;

/** 独立 Python DeepSearch SSE API 的 Java 客户端契约。 */
public interface DeepSearchStreamClient {

    DeepSearchFinalResult stream(String pythonService,
                                 String endpoint,
                                 DeepSearchStartRequest request,
                                 Consumer<DeepSearchStreamEvent> eventConsumer);
}
