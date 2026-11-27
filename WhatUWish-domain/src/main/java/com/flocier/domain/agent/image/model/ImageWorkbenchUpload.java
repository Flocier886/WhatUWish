package com.flocier.domain.agent.image.model;

import lombok.Builder;
import lombok.Value;

/**
 * 工作台一次上传的参考图或遮罩图。
 *
 * <p>内容只在一次生成调用内存在，不进入前端持久状态、Runtime Event 或日志。</p>
 */
@Value
@Builder
public class ImageWorkbenchUpload {
    /** 浏览器给出的原始文件名，仅用于展示与落账。 */
    String fileName;
    /** 浏览器声明的 MIME；必须与字节签名一致。 */
    String declaredMimeType;
    /** 受限的图片字节。 */
    byte[] content;
}
