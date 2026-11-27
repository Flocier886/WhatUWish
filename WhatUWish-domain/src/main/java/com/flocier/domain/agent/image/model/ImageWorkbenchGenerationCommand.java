package com.flocier.domain.agent.image.model;

import java.util.List;
import lombok.Builder;
import lombok.Value;

/**
 * 图片工作台一次直接生成请求。
 *
 * <p>它承载已经进入服务端的受控上传内容；Agent Run、Tool Invocation 与 Runtime Event
 * 都不参与这个用例。</p>
 */
@Value
@Builder
public class ImageWorkbenchGenerationCommand {
    String sessionId;
    String prompt;
    /** images / edits；为空时由参考图数量推导。 */
    String mode;
    String outputFileName;
    String size;
    Integer count;
    List<ImageWorkbenchUpload> references;
    List<ImageWorkbenchUpload> masks;
}
