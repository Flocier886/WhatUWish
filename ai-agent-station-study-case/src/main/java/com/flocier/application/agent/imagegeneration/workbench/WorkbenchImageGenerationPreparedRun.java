package com.flocier.application.agent.imagegeneration.workbench;

import java.util.List;
import lombok.Value;

/** 控制器建立 SSE 订阅前生成的稳定运行身份；不包含文件内容或内部 locator。 */
@Value
public class WorkbenchImageGenerationPreparedRun {
    String sessionId;
    String runId;
    String requestId;
    WorkbenchImageGenerationCommand command;

    public List<WorkbenchImageInput> references() {
        return command.getReferences() == null ? List.of() : command.getReferences();
    }

    public List<WorkbenchImageInput> masks() {
        return command.getMasks() == null ? List.of() : command.getMasks();
    }
}
