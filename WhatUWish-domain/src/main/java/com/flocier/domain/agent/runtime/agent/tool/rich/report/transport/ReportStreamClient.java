package com.flocier.domain.agent.runtime.agent.tool.rich.report.transport;

import com.flocier.domain.agent.runtime.agent.tool.rich.report.protocol.ReportStartRequest;
import com.flocier.domain.agent.runtime.agent.tool.rich.report.protocol.ReportFinalResult;
import com.flocier.domain.agent.runtime.agent.tool.rich.report.protocol.ReportStreamEvent;
import com.flocier.domain.agent.runtime.agent.tool.rich.report.protocol.ReportContentDelta;

import java.util.function.Consumer;

/** 独立 Python Report SSE API 的 Java 客户端契约。 */
public interface ReportStreamClient {
    ReportFinalResult stream(String pythonService, String endpoint, ReportStartRequest request,
                             Consumer<ReportStreamEvent> eventConsumer,
                             Consumer<ReportContentDelta> deltaConsumer);
}
