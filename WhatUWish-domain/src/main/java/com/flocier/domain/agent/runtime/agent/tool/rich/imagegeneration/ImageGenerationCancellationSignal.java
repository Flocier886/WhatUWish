package com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration;

import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.protocol.ImageGenerationCancelledException;

/**
 * 图片生成执行链的协作式取消信号。
 *
 * <p>与 Agent Run 的取消令牌同构：执行内核只读取信号，是否受理、何时登记由入口决定。
 * 默认实现为空信号（从不取消），保持既有调用方与测试替身兼容。</p>
 */
public interface ImageGenerationCancellationSignal {

    /** 是否已受理取消且尚未确认终态。 */
    boolean isCancelled();

    /** 已取消时注册的回调立即执行，用于中断阻塞流。 */
    default void onCancel(Runnable listener) {
        if (listener != null && isCancelled()) {
            listener.run();
        }
    }

    /** 阻塞调用结束后移除回调，默认无监听器可移除。 */
    default void removeCancelListener(Runnable listener) {
        // 默认实现不持久保存监听器。
    }

    /** 取消已受理时立即抛出受控取消异常；未取消保持空操作。 */
    static void throwIfCancelled(ImageGenerationCancellationSignal signal) {
        if (signal != null && signal.isCancelled()) {
            throw new ImageGenerationCancelledException();
        }
    }
}
