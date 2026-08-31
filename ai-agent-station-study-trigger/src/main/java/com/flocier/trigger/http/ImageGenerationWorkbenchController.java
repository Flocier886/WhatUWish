package com.flocier.trigger.http;

import com.flocier.application.agent.imagegeneration.workbench.WorkbenchImageGenerationCommand;
import com.flocier.application.agent.imagegeneration.workbench.WorkbenchImageGenerationExecutionService;
import com.flocier.application.agent.imagegeneration.workbench.WorkbenchImageGenerationPreparedRun;
import com.flocier.application.agent.imagegeneration.workbench.WorkbenchImageInput;
import com.flocier.application.agent.runtimeevent.RuntimeEventScope;
import com.flocier.application.agent.runtimeevent.RuntimeEventSessionRegistry;
import com.flocier.application.agent.runtimeevent.RuntimeEventSseEmitterSubscription;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.CrossOrigin;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyEmitter;

/** 图片工作台上传和运行入口。模型配置、文件 locator 与图片内容均不回传浏览器状态。 */
@RestController
@RequestMapping("/api/v1/image-generation-workbench")
@CrossOrigin(origins = "*", allowedHeaders = "*", exposedHeaders = {"X-Run-Id", "X-Request-Id"}, methods = {RequestMethod.POST, RequestMethod.OPTIONS})
@RequiredArgsConstructor
public class ImageGenerationWorkbenchController {
    private final WorkbenchImageGenerationExecutionService executionService;
    private final RuntimeEventSessionRegistry runtimeEventSessionRegistry;

    @PostMapping(value = "run", consumes = MediaType.MULTIPART_FORM_DATA_VALUE, produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public ResponseBodyEmitter run(
            @RequestParam("sessionId") String sessionId,
            @RequestParam("prompt") String prompt,
            @RequestParam(name = "mode", required = false) String mode,
            @RequestParam(name = "outputFileName", required = false) String outputFileName,
            @RequestParam(name = "size", required = false) String size,
            @RequestParam(name = "n", required = false) Integer count,
            @RequestParam(name = "references", required = false) List<MultipartFile> references,
            @RequestParam(name = "masks", required = false) List<MultipartFile> masks,
            HttpServletResponse response
    ) throws IOException {
        WorkbenchImageGenerationPreparedRun preparedRun = executionService.prepare(WorkbenchImageGenerationCommand.builder()
                .sessionId(sessionId).prompt(prompt).mode(mode).outputFileName(outputFileName).size(size).count(count)
                .references(inputs(references)).masks(inputs(masks)).build());
        response.setContentType(MediaType.TEXT_EVENT_STREAM_VALUE);
        response.setCharacterEncoding("UTF-8");
        response.setHeader("Cache-Control", "no-cache");
        response.setHeader("Connection", "keep-alive");
        response.setHeader("X-Run-Id", preparedRun.getRunId());
        response.setHeader("X-Request-Id", preparedRun.getRequestId());
        ResponseBodyEmitter emitter = new ResponseBodyEmitter(0L);
        RuntimeEventSseEmitterSubscription.open(emitter, runtimeEventSessionRegistry,
                new RuntimeEventScope(preparedRun.getSessionId(), preparedRun.getRunId(), preparedRun.getRequestId(),
                        WorkbenchImageGenerationExecutionService.AGENT_ID));
        executionService.dispatch(preparedRun);
        return emitter;
    }

    private List<WorkbenchImageInput> inputs(List<MultipartFile> files) throws IOException {
        if (files == null || files.isEmpty()) return List.of();
        java.util.ArrayList<WorkbenchImageInput> values = new java.util.ArrayList<>();
        for (MultipartFile file : files) {
            if (file == null || file.isEmpty()) {
                throw new IllegalArgumentException("上传图片不能为空");
            }
            values.add(WorkbenchImageInput.builder().fileName(file.getOriginalFilename())
                    .declaredMimeType(file.getContentType()).content(file.getBytes()).build());
        }
        return List.copyOf(values);
    }
}
