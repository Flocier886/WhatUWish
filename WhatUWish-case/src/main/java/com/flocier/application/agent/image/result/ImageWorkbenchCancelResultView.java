package com.flocier.application.agent.image.result;

import lombok.Builder;
import lombok.Value;

/**
 * 图片工作台取消受理结果。
 *
 * <p>{@code accepted=true} 只表示停止信号已受理，随后同步生成会收敛为 cancelled 终态；
 * {@code accepted=false} 表示执行已是终态。{@code retryable} 标记重复取消是否仍有意义：
 * 仍在停止中为 true，已终态为 false。</p>
 */
@Value
@Builder
public class ImageWorkbenchCancelResultView {
    String executionId;
    String status;
    boolean accepted;
    boolean retryable;
}
