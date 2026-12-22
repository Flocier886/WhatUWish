package com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.protocol;

/**
 * 图片生成在获得可信终态前收到协作式取消。
 *
 * <p>只由执行内核/流传输在取消信号受理后抛出；入口据此把专属执行记录收敛为
 * cancelled 终态，并保留已经登记的输出 Artifact。</p>
 */
public class ImageGenerationCancelledException extends RuntimeException {

    public static final String ERROR_CODE = "image_generation_cancelled";
    public static final String MESSAGE = "图片生成已由用户取消。";

    public ImageGenerationCancelledException() {
        super(MESSAGE);
    }
}
