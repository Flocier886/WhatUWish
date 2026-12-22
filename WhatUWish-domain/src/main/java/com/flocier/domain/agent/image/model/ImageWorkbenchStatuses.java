package com.flocier.domain.agent.image.model;

import java.util.Locale;
import java.util.Set;

/**
 * 图片工作台专属执行状态与取消错误码的单一来源。
 *
 * <p>与 Agent Run 的取消语义对齐：running → cancelling（仅进程内信号）→ 终态
 * completed / failed / cancelled；终态一旦写入不再被取消覆盖。</p>
 */
public final class ImageWorkbenchStatuses {

    public static final String RUNNING = "running";
    public static final String CANCELLING = "cancelling";
    public static final String COMPLETED = "completed";
    public static final String FAILED = "failed";
    public static final String CANCELLED = "cancelled";

    public static final String ERROR_CODE_CANCELLED = "image_generation_cancelled";
    public static final String ERROR_CODE_NOT_CANCELLABLE = "image_generation_not_cancellable";
    public static final String CANCELLED_SUMMARY = "图片生成已由用户取消。";

    private static final Set<String> TERMINAL = Set.of(COMPLETED, FAILED, CANCELLED);

    private ImageWorkbenchStatuses() {
    }

    public static String normalize(String status) {
        return status == null ? "" : status.trim().toLowerCase(Locale.ROOT);
    }

    public static boolean isTerminal(String status) {
        return TERMINAL.contains(normalize(status));
    }
}
